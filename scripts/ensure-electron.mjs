/**
 * Bảo đảm phần lõi Electron đã có trong node_modules trước khi mở app (chạy qua "predev").
 * Lý do: npm bản mới có thể chặn script cài đặt của Electron, và trên Node.js 26 thư viện
 * giải nén của Electron dừng giữa chừng mà không báo lỗi → máy mới tải code về không mở được app.
 * Ở đây tự tải rồi giải nén bằng tar.exe có sẵn trong Windows 10/11.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';

const require = createRequire(import.meta.url);
const electronDir = path.dirname(require.resolve('electron/package.json'));
const { version } = require('electron/package.json');
const distDir = path.join(electronDir, 'dist');
const exePath = path.join(distDir, 'electron.exe');
const pathFile = path.join(electronDir, 'path.txt');

function isInstalled() {
  try {
    return (
      fs.existsSync(exePath) &&
      fs.readFileSync(path.join(distDir, 'version'), 'utf-8').trim().replace(/^v/, '') === version &&
      fs.readFileSync(pathFile, 'utf-8') === 'electron.exe'
    );
  } catch {
    return false;
  }
}

if (process.platform === 'win32' && !isInstalled()) {
  console.log(`Dang tai Electron ${version} (khoang 120 MB, chi can lam 1 lan)...`);
  const { downloadArtifact } = await import('@electron/get');
  const cacheRoot = path.join(electronDir, '..', '.cache', 'electron');
  const zipPath = await downloadArtifact({
    version,
    artifactName: 'electron',
    platform: 'win32',
    arch: process.arch,
    cacheRoot,
    checksums: require('electron/checksums.json'),
  });

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-xf', zipPath, '-C', distDir], { stdio: 'inherit' });
  fs.writeFileSync(pathFile, 'electron.exe');
  fs.rmSync(cacheRoot, { recursive: true, force: true });

  if (!isInstalled()) {
    throw new Error('Chua cai duoc Electron. Hay kiem tra ket noi Internet roi mo lai.');
  }
  console.log('Da cai xong Electron.');
}
