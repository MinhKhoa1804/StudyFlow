import { app } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { convertWordToPdf, WORD_EXTENSIONS } from './word';

export interface ExtractedChunk {
  pageNumber: number;
  content: string;
}

export interface ImportedDocumentData {
  id: string;
  name: string;
  ext: string;
  filePath: string;
  pageCount: number;
  hasText: boolean;
  chunks: ExtractedChunk[];
}

const IMAGE_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.doc',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);

const dynamicImport = new Function(
  'specifier',
  'return import(specifier)'
) as (specifier: string) => Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')>;

/**
 * Đường dẫn tới file trong node_modules. Ở bản cài đặt (.exe), các thư viện cần nạp
 * bằng đường dẫn file (pdfjs, sql.js) được để ngoài gói nén: app.asar.unpacked.
 */
export function getNodeModulePath(...parts: string[]): string {
  const appRoot = app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked');
  return path.join(appRoot, 'node_modules', ...parts);
}

function getDocumentsRoot(): string {
  return path.join(app.getPath('userData'), 'documents');
}

/**
 * File dùng để hiển thị và cho AI đọc: PDF là chính nó, Word là bản PDF đổi sẵn nằm cạnh file gốc.
 * Trả về null nếu tài liệu không có dạng trang (ảnh, văn bản).
 */
export function getPagedPdfPath(doc: { ext: string; filePath: string }): string | null {
  const ext = doc.ext.toLowerCase();
  if (ext === '.pdf') return doc.filePath;
  if (WORD_EXTENSIONS.has(ext)) return `${doc.filePath}.pdf`;
  return null;
}

function sanitizeFileName(fileName: string): string {
  return fileName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
}

async function extractPdfPages(filePath: string): Promise<{
  pageCount: number;
  chunks: ExtractedChunk[];
}> {
  const pdfjsPath = getNodeModulePath('pdfjs-dist', 'legacy', 'build', 'pdf.mjs');
  const workerPath = getNodeModulePath('pdfjs-dist', 'legacy', 'build', 'pdf.worker.mjs');

  const pdfjs = await dynamicImport(pathToFileURL(pdfjsPath).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

  // PDF.js cần đường dẫn dùng dấu "/" và kết thúc bằng "/"
  const assetDir = (dir: string): string =>
    `${getNodeModulePath('pdfjs-dist', dir).replace(/\\/g, '/')}/`;

  const fileBytes = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjs.getDocument({
    data: fileBytes,
    useSystemFonts: true,
    verbosity: 0,
    // Bảng mã chữ & font chuẩn: trích đúng chữ từ PDF dùng font không nhúng / bảng mã CJK
    cMapUrl: assetDir('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assetDir('standard_fonts'),
    wasmUrl: assetDir('wasm'),
  });

  let pdfDoc: Awaited<typeof loadingTask.promise>;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    await loadingTask.destroy().catch(() => undefined);
    throw friendlyPdfError(err);
  }
  const pageCount = pdfDoc.numPages;
  const chunks: ExtractedChunk[] = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (pageText.length > 0) {
      chunks.push({ pageNumber: pageNum, content: pageText });
    }
  }

  await loadingTask.destroy();
  return { pageCount, chunks };
}

/**
 * Đọc file chữ: ưu tiên UTF-8; nếu file được lưu bằng bảng mã cũ của Windows
 * (thường gặp với Notepad đời cũ) thì thử giải mã windows-1258 (tiếng Việt).
 */
export function readTextFileSmart(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  const utf8 = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  if (!utf8.includes('�')) return utf8;
  for (const enc of ['windows-1258', 'windows-1252']) {
    try {
      // windows-1258 ghép dấu rời → gộp lại thành chữ có dấu chuẩn (NFC)
      return new TextDecoder(enc).decode(bytes).normalize('NFC');
    } catch {
      // bảng mã không được hỗ trợ → thử cái tiếp theo
    }
  }
  return utf8;
}

function friendlyPdfError(err: unknown): Error {
  const name = err instanceof Error ? err.name : '';
  if (name === 'PasswordException') {
    return new Error('File PDF này có đặt mật khẩu nên StudyFlow không mở được.');
  }
  if (name === 'InvalidPDFException' || name === 'FormatError') {
    return new Error('File PDF này bị hỏng hoặc không đúng định dạng PDF.');
  }
  return new Error('Không đọc được file PDF này. Bạn thử mở và lưu lại file rồi thêm lại nhé.');
}

function extractTextSections(filePath: string): {
  pageCount: number;
  chunks: ExtractedChunk[];
} {
  const raw = readTextFileSmart(filePath).trim();
  if (!raw) {
    return { pageCount: 1, chunks: [] };
  }

  const maxCharsPerSection = 1200;
  const paragraphs = raw.split(/\n\s*\n/);
  const chunks: ExtractedChunk[] = [];
  let buffer = '';
  let sectionIndex = 1;

  for (const para of paragraphs) {
    const clean = para.trim();
    if (!clean) continue;

    if (buffer.length > 0 && buffer.length + clean.length + 2 > maxCharsPerSection) {
      chunks.push({ pageNumber: sectionIndex, content: buffer });
      sectionIndex += 1;
      buffer = clean;
    } else {
      buffer = buffer ? `${buffer}\n\n${clean}` : clean;
    }
  }

  if (buffer) {
    chunks.push({ pageNumber: sectionIndex, content: buffer });
  }

  return {
    pageCount: Math.max(1, chunks.length),
    chunks,
  };
}

export async function copyAndExtractDocument(
  subjectId: string,
  sourcePath: string
): Promise<ImportedDocumentData> {
  const originalName = path.basename(sourcePath);
  const ext = path.extname(originalName).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(
      'Loại file này chưa được hỗ trợ. StudyFlow đọc được PDF, Word (.docx, .doc), Ảnh (PNG/JPG/WEBP), TXT và Markdown (.md).'
    );
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    throw new Error('Không tìm thấy file trên máy (có thể file đã bị di chuyển hoặc xóa).');
  }
  if (!stat.isFile()) {
    throw new Error('Đây là thư mục, không phải file. Hãy chọn từng file bên trong.');
  }
  if (stat.size > 300 * 1024 * 1024) {
    throw new Error('File lớn hơn 300 MB, quá nặng để mở mượt trong StudyFlow.');
  }

  const id = crypto.randomUUID();
  const subjectDir = path.join(getDocumentsRoot(), subjectId);
  fs.mkdirSync(subjectDir, { recursive: true });

  const destPath = path.join(subjectDir, `${id}-${sanitizeFileName(originalName)}`);
  fs.copyFileSync(sourcePath, destPath);

  try {
    if (ext in IMAGE_MIME_MAP) {
      return {
        id,
        name: originalName,
        ext,
        filePath: destPath,
        pageCount: 1,
        hasText: false,
        chunks: [],
      };
    }

    const pdfPath = getPagedPdfPath({ ext, filePath: destPath });
    if (pdfPath && pdfPath !== destPath) await convertWordToPdf(destPath, pdfPath);
    const extracted = pdfPath ? await extractPdfPages(pdfPath) : extractTextSections(destPath);

    return {
      id,
      name: originalName,
      ext,
      filePath: destPath,
      pageCount: extracted.pageCount,
      hasText: extracted.chunks.length > 0,
      chunks: extracted.chunks,
    };
  } catch (err) {
    removeStoredFile({ ext, filePath: destPath });
    throw err;
  }
}

export function removeStoredFile(doc: { ext: string; filePath: string }): void {
  for (const filePath of new Set([doc.filePath, getPagedPdfPath(doc) ?? doc.filePath])) {
    try {
      fs.rmSync(filePath, { force: true });
    } catch (err) {
      // File đang bị chương trình khác mở → bỏ qua, không làm hỏng thao tác xóa
      console.warn('[StudyFlow] Không xóa được file tài liệu:', err);
    }
  }
}

export function removeSubjectDocumentsDir(subjectId: string): void {
  const subjectDir = path.join(getDocumentsRoot(), subjectId);
  try {
    fs.rmSync(subjectDir, { recursive: true, force: true });
  } catch (err) {
    console.warn('[StudyFlow] Không xóa được thư mục tài liệu:', err);
  }
}

export async function readStoredDocumentContent(
  doc: { id: string; name: string; ext: string; filePath: string; pageCount: number }
): Promise<{
  id: string;
  name: string;
  ext: string;
  pageCount: number;
  pdfBytes?: Uint8Array;
  imageBytes?: Uint8Array;
  mimeType?: string;
  textContent?: string;
} | null> {
  const pdfPath = getPagedPdfPath(doc);
  if (!fs.existsSync(doc.filePath) && !(pdfPath && fs.existsSync(pdfPath))) {
    return null;
  }

  if (pdfPath) {
    // Bản PDF đổi từ Word bị mất → đổi lại từ file gốc
    if (!fs.existsSync(pdfPath)) await convertWordToPdf(doc.filePath, pdfPath);
    const buffer = fs.readFileSync(pdfPath);
    return {
      id: doc.id,
      name: doc.name,
      ext: doc.ext,
      pageCount: doc.pageCount,
      pdfBytes: new Uint8Array(buffer),
    };
  }

  if (doc.ext in IMAGE_MIME_MAP) {
    const buffer = fs.readFileSync(doc.filePath);
    return {
      id: doc.id,
      name: doc.name,
      ext: doc.ext,
      pageCount: 1,
      imageBytes: new Uint8Array(buffer),
      mimeType: IMAGE_MIME_MAP[doc.ext],
    };
  }

  return {
    id: doc.id,
    name: doc.name,
    ext: doc.ext,
    pageCount: doc.pageCount,
    textContent: readTextFileSmart(doc.filePath),
  };
}
