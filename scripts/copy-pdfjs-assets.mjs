// Chép các file phụ trợ của PDF.js vào public/pdfjs/ để trình xem PDF dùng được:
//  - wasm/: bộ giải mã ảnh scan JBIG2 + CCITT (jbig2.wasm), JPEG2000 (openjpeg), màu ICC (qcms)
//  - cmaps/, standard_fonts/, iccs/: bảng mã chữ & font chuẩn cho PDF không nhúng font
// Thiếu các file này thì PDF scan hiện trang trắng, chữ bị sai font.
// Tự chạy trước "npm run dev" và "npm run build" (predev / prebuild).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules', 'pdfjs-dist');
const target = path.join(root, 'public', 'pdfjs');

const WASM_FILES = [
  'jbig2.wasm',
  'jbig2_nowasm_fallback.js',
  'openjpeg.wasm',
  'openjpeg_nowasm_fallback.js',
  'qcms_bg.wasm',
];

fs.rmSync(target, { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'iccs']) {
  fs.cpSync(path.join(source, dir), path.join(target, dir), { recursive: true });
}
fs.mkdirSync(path.join(target, 'wasm'), { recursive: true });
for (const file of WASM_FILES) {
  fs.copyFileSync(path.join(source, 'wasm', file), path.join(target, 'wasm', file));
}
console.log('[StudyFlow] Đã chép file phụ trợ PDF.js vào public/pdfjs');
