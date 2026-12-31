import { BrowserWindow } from 'electron';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * File Word được đổi sang PDF ngay lúc thêm vào môn học, nhờ đó giữ nguyên định dạng và dùng
 * chung mọi tính năng của trình xem PDF (số trang, đánh dấu, trích dẫn AI, toàn màn hình).
 *   1. Máy có Microsoft Word → nhờ Word xuất PDF (giống bản gốc nhất, đọc được cả .doc cũ).
 *   2. Máy không có Word → vẽ file .docx bằng docx-preview trong cửa sổ ẩn rồi in ra PDF.
 */
export const WORD_EXTENSIONS = new Set(['.docx', '.doc']);

const WORD_TIMEOUT_MS = 120_000;
const PREVIEW_TIMEOUT_MS = 60_000;

const EXIT_NO_WORD = 3;
const EXIT_PASSWORD = 4;

// Không dùng dấu nháy kép trong đoạn lệnh này: nó được truyền thẳng qua tham số dòng lệnh.
const WORD_EXPORT_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
try { $word = New-Object -ComObject Word.Application } catch { exit ${EXIT_NO_WORD} }
$mine = @(Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id })
if ($mine.Count -eq 1) { [Console]::Out.WriteLine('WINWORD=' + $mine[0].Id); [Console]::Out.Flush() }
$code = 0
try {
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $word.AutomationSecurity = 3
  $doc = $word.Documents.Open($env:STUDYFLOW_WORD_SRC, $false, $true, $false, 'studyflow-khong-co-mat-khau')
  try { $doc.ExportAsFixedFormat($env:STUDYFLOW_WORD_DST, 17) } finally { $doc.Close([ref]0) }
} catch {
  $code = 1
  if ($_.Exception.HResult -eq -2146822880 -or $_.Exception.InnerException.HResult -eq -2146822880) { $code = ${EXIT_PASSWORD} }
  [Console]::Error.WriteLine($_.Exception.Message)
} finally {
  if ($word.Documents.Count -eq 0) { $word.Quit([ref]0) } else { $word.Visible = $true }
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
exit $code
`;

function powershellPath(): string {
  return path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  );
}

/** Word bị treo → chỉ tắt đúng tiến trình Word ẩn do StudyFlow mở, không đụng Word người dùng đang dùng. */
function stopHiddenWord(pid: number): void {
  execFile(
    powershellPath(),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-Process -Id ${pid} -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'WINWORD' -and $_.MainWindowHandle -eq 0 } | Stop-Process -Force`,
    ],
    { windowsHide: true },
    () => undefined
  );
}

type WordResult = 'ok' | 'no-word' | 'password' | 'failed';

function exportWithWord(sourcePath: string, pdfPath: string): Promise<WordResult> {
  if (process.platform !== 'win32' || process.env.STUDYFLOW_NO_WORD === '1') {
    return Promise.resolve('no-word');
  }
  return new Promise((resolve) => {
    const child = spawn(
      powershellPath(),
      ['-NoProfile', '-NonInteractive', '-Command', WORD_EXPORT_SCRIPT],
      {
        windowsHide: true,
        env: { ...process.env, STUDYFLOW_WORD_SRC: sourcePath, STUDYFLOW_WORD_DST: pdfPath },
      }
    );
    let output = '';
    let errorText = '';
    let settled = false;
    const finish = (result: WordResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result === 'failed') console.warn('[StudyFlow] Word không xuất được PDF:', errorText.trim());
      resolve(result);
    };
    const timer = setTimeout(() => {
      errorText = 'quá thời gian chờ';
      child.kill();
      const pid = Number(/WINWORD=(\d+)/.exec(output)?.[1]);
      if (pid) stopHiddenWord(pid);
      finish('failed');
    }, WORD_TIMEOUT_MS);
    child.stdout.on('data', (data) => (output += String(data)));
    child.stderr.on('data', (data) => (errorText += String(data)));
    child.on('error', () => finish('no-word'));
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(pdfPath)) finish('ok');
      else if (code === EXIT_NO_WORD) finish('no-word');
      else if (code === EXIT_PASSWORD) finish('password');
      else finish('failed');
    });
  });
}

function readLibrary(...parts: string[]): string {
  return fs.readFileSync(path.join(__dirname, '../node_modules', ...parts), 'utf-8');
}

/** Vẽ .docx trong cửa sổ ẩn, tách biệt hoàn toàn (không mạng, không cầu nối tới app) rồi in ra PDF. */
async function exportWithPreview(sourcePath: string, pdfPath: string): Promise<void> {
  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'word-preview',
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Chỉ cho nạp dữ liệu nằm sẵn trong file Word, chặn mọi địa chỉ khác
    win.webContents.session.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !/^(about:|data:|blob:)/i.test(details.url) })
    );
    await win.loadURL('about:blank');
    const work = (async () => {
      await win.webContents.executeJavaScript(`${readLibrary('jszip', 'dist', 'jszip.min.js')};0`);
      await win.webContents.executeJavaScript(
        `${readLibrary('docx-preview', 'dist', 'docx-preview.min.js')};0`
      );
      const base64 = fs.readFileSync(sourcePath).toString('base64');
      const size = (await win.webContents.executeJavaScript(`(async () => {
        const bytes = Uint8Array.from(atob('${base64}'), (c) => c.charCodeAt(0));
        const style = document.createElement('style');
        document.head.appendChild(style);
        await docx.renderAsync(bytes, document.body, undefined, {
          inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false,
          renderAltChunks: false, useBase64URL: true,
        });
        await document.fonts.ready;
        await Promise.all([...document.images].map((img) => img.decode().catch(() => undefined)));
        const first = document.querySelector('section.docx');
        const css = first ? getComputedStyle(first) : null;
        const width = css ? parseFloat(css.width) : 794;
        const height = css ? parseFloat(css.minHeight) || 1123 : 1123;
        const pad = css ? [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft] : ['72px', '72px', '72px', '72px'];
        // Lề giấy giao cho máy in lo → đoạn dài tự sang trang vẫn có lề trên/dưới
        style.textContent = '@page { size: ' + width + 'px ' + height + 'px; margin: ' + pad.join(' ') + '; }' +
          'html, body { margin: 0; background: #fff; }' +
          'section.docx { width: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; }' +
          'section.docx + section.docx { break-before: page; }' +
          'section.docx > header, section.docx > footer { margin: 0 !important; min-height: 0 !important; }';
        return { width, height };
      })()`)) as { width: number; height: number };
      if (!size) throw new Error('Không đọc được nội dung file Word.');
      return win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), PREVIEW_TIMEOUT_MS);
    });
    fs.writeFileSync(pdfPath, await Promise.race([work, timeout]));
  } finally {
    if (timer) clearTimeout(timer);
    win.destroy();
  }
}

// Mỗi lúc chỉ đổi 1 file: mở nhiều Word cùng lúc vừa nặng máy vừa dễ lỗi
let queue: Promise<unknown> = Promise.resolve();

export function convertWordToPdf(sourcePath: string, pdfPath: string): Promise<void> {
  const run = queue.then(() => convertNow(sourcePath, pdfPath));
  queue = run.catch(() => undefined);
  return run;
}

async function convertNow(sourcePath: string, pdfPath: string): Promise<void> {
  const result = await exportWithWord(sourcePath, pdfPath);
  if (result === 'ok') return;
  if (result === 'password') {
    throw new Error('File Word này có đặt mật khẩu. Bạn mở bằng Word, bỏ mật khẩu, lưu lại rồi thêm lại nhé.');
  }
  if (path.extname(sourcePath).toLowerCase() === '.doc') {
    throw new Error(
      result === 'no-word'
        ? 'File .doc (Word đời cũ) chỉ đọc được khi máy có cài Microsoft Word. Bạn lưu lại thành .docx hoặc PDF rồi thêm nhé.'
        : 'Word không mở được file này. Bạn thử mở bằng Word, lưu lại thành .docx rồi thêm lại nhé.'
    );
  }
  try {
    await exportWithPreview(sourcePath, pdfPath);
  } catch (err) {
    fs.rmSync(pdfPath, { force: true });
    console.warn('[StudyFlow] Không vẽ được file Word:', err);
    throw new Error(
      'Không đọc được file Word này (file hỏng hoặc có mật khẩu). Bạn thử mở bằng Word rồi lưu lại, hoặc xuất ra PDF rồi thêm nhé.'
    );
  }
}
