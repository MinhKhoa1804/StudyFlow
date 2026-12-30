# StudyFlow — Tài liệu dự án (CLAUDE.md)

## Tổng quan
**StudyFlow** là ứng dụng máy tính Windows gọn nhẹ giúp sinh viên học tập tập trung theo từng môn học:
1. **Không gian môn học:** Thêm / Sửa (bấm đúp) / Xóa môn học ở cột trái; mỗi môn lưu riêng tài liệu, ghi chú Markdown và lịch sử hỏi đáp AI. App nhớ môn và tab đang mở lần trước.
2. **Đọc tài liệu & Ghi chú cạnh nhau:** Xem PDF, Ảnh (`PNG`/`JPG`/`WEBP`) và Text (`TXT`/`MD`) ngay trong app. Thêm file bằng nút hoặc **kéo-thả từ File Explorer**. PDF tự **vừa khít bề ngang**, chỉ vẽ các trang đang nhìn thấy (mở giáo trình vài trăm trang vẫn nhẹ), có ô gõ số trang, phím ← →, `+ - 0`, Ctrl + lăn chuột, giữ chuột kéo di chuyển; **nhớ vị trí đọc + zoom của từng tài liệu** (localStorage `studyflow.readingPos.<docId>`, PDF lưu theo trang + vị trí trong trang) nên chuyển tài liệu / tắt app rồi mở lại vẫn đúng chỗ (bấm trích dẫn AI thì ưu tiên trang trích dẫn). Khung ghi chú có thanh định dạng (tiêu đề, đậm, nghiêng, gạch đầu dòng, việc cần làm, trích dẫn, công thức), Ctrl+B/I, tự nối gạch đầu dòng khi Enter, tự lưu sau 0,5 giây; xem đẹp có bảng & checklist (`remark-gfm`).
3. **Trợ lý AI đọc tài liệu:** Gemini API Key lưu mã hóa bằng `safeStorage` (hoặc `.env.local` dự phòng) — **key gốc không bao giờ gửi sang giao diện**, chỉ gửi bản che. Cài đặt có nút **Kiểm tra Key** / **Xóa Key** và hướng dẫn 3 bước lấy key. AI tìm đoạn liên quan cục bộ (khớp nguyên từ + cụm 2 từ, không dấu), gửi kèm 3 lượt hỏi đáp gần nhất để hiểu câu hỏi nối tiếp, **đọc được cả ảnh (`PNG`/`JPG`/`WEBP`) và PDF scan** (PDF không trích được chữ) bằng cách gửi nguyên file cho Gemini dạng `inlineData`; **PDF có chữ nhưng lẫn trang scan** (trang có dưới 40 ký tự) thì dùng `pdf-lib` tách riêng các trang đó thành PDF nhỏ (tối đa 60 trang/file, kèm bảng "thứ tự trang → số trang gốc" để trích dẫn đúng trang, có bộ nhớ đệm) (ưu tiên file nhỏ, tổng tối đa 12 MB / 20 file mỗi lần hỏi; file lớn bị bỏ qua và được báo trong câu trả lời), trả lời 2 khung: **"Theo tài liệu"** (trích dẫn bấm được → mở đúng file, đúng trang) và **"AI giải thích thêm"**. Mỗi câu trả lời có nút **Thêm vào ghi chú** và **Sao chép**; có câu hỏi gợi ý cho người mới.
4. **Đồng hồ Pomodoro & Giao diện Sáng/Tối:** Pomodoro `25/5`, `50/10` tính giờ theo đồng hồ hệ thống (chạy đúng cả khi thu nhỏ cửa sổ), hết giờ học → chuông + thông báo Windows + nhấp nháy Taskbar + **tự chạy giờ nghỉ**; giờ còn lại hiện trên tiêu đề cửa sổ. Dark Mode lưu bền vững.

## Công nghệ sử dụng (ưu tiên nhẹ & ổn định trên Windows)
- **Desktop shell:** Electron (`electron/`) — chỉ cho chạy 1 cửa sổ (single instance), link ngoài luôn mở bằng trình duyệt mặc định
- **Ổ D là nơi lưu mặc định (ổ C của người dùng gần đầy):**
  - Dữ liệu (DB, tài liệu tải lên, key, bộ nhớ đệm Chromium, log, crash dump): `D:\StudyFlow\Data` — `resolveDataDir()` trong `main.ts` (thứ tự: `STUDYFLOW_USER_DATA` → `D:\StudyFlow\Data` nếu có ổ D → `%APPDATA%\studyflow-mvp`). Dữ liệu cũ ở `%APPDATA%\studyflow-mvp` đã được chuyển sang đây (16/12/2026).
  - App đã cài: `D:\StudyFlow\App` (macro `customInit` trong `build/installer.nsh`; bộ cài tự gỡ bản cũ ở ổ C).
  - Bộ cài tạo ra: `D:\StudyFlow\BoCaiDat` (`directories.output`); bộ nhớ đệm & file tạm khi build: `D:\StudyFlow\Cache` (đặt trong `Tao-File-Cai-Dat.bat`).
  - Bản sao lưu DB thủ công: `D:\StudyFlow\SaoLuu`. File tài liệu không còn trong danh sách app nhưng giữ lại: `D:\StudyFlow\KhoiPhuc`.
  - **Lưu ý khi dời thư mục dữ liệu:** `documents.file_path` lưu đường dẫn TUYỆT ĐỐI → phải cập nhật cột này theo, rồi mở thử từng tài liệu (lần dời 16/12 quên bước này nên tài liệu cũ không mở được; đã sửa 29/12/2026).
  - Riêng mã nguồn dự án (thư mục này, kể cả `node_modules`) vẫn ở ổ C.
- **Đóng gói:** `electron-builder` → bộ cài NSIS một-cú-nhấp `D:\StudyFlow\BoCaiDat\StudyFlow-Setup-<version>.exe` (cài cho tài khoản hiện tại, không cần quyền Admin, tạo lối tắt Desktop + Start Menu, gỡ cài đặt KHÔNG xóa dữ liệu, không giữ bản sao bộ cài trong `%LOCALAPPDATA%` — macro `customInstall`). Cấu hình ở mục `"build"` trong `package.json`:
  - `pdfjs-dist` và `sql.js` được để ngoài gói nén (`asarUnpack`) vì nạp bằng đường dẫn file → luôn lấy đường dẫn qua `getNodeModulePath()` trong `documents.ts` (tự đổi `app.asar` → `app.asar.unpacked`).
  - Đã loại bớt file không cần (`@napi-rs/canvas`, các bản sql.js khác `sql-wasm.*`, pdfjs `web/types/build`, ngôn ngữ Chromium ngoài `vi`/`en-US`).
  - Thư viện chỉ dùng ở giao diện (React, lucide, react-markdown…) nằm trong `devDependencies` vì Vite đã gộp sẵn vào `dist/`; chỉ thư viện Main Process cần lúc chạy mới để trong `dependencies`.
  - Bản cài và bản `.bat` dùng chung thư mục dữ liệu; `setAppUserModelId('com.studyflow.app')` (trùng `appId`, cần cho thông báo Windows).
- **Giao diện:** React 19 + TypeScript + Vite (`src/`) + CSS biến màu Light/Dark (`src/styles/index.css`)
- **Icon:** `lucide-react`
- **Lưu trữ cục bộ:** SQLite qua `sql.js` (WebAssembly), lưu tại `D:\StudyFlow\Data\studyflow.db`; file tài liệu chép vào `D:\StudyFlow\Data\documents\`. Thay đổi được gom lại và ghi file sau 400ms (`persistDatabase`), thao tác xóa/nhập tài liệu ghi ngay (`flushDatabase`), và luôn ghi lần cuối khi thoát app (`before-quit`).
- **Bảo mật API Key:** `safeStorage` của Electron (mã hóa theo tài khoản Windows); gọi Gemini bằng header `x-goog-api-key`, timeout 90 giây (180 giây khi có gửi kèm ảnh / PDF scan)
- **Đọc & hiển thị PDF:** `pdfjs-dist` (trích chữ từng trang ở Main Process; ở giao diện worker được nạp qua `pdf.worker.min.mjs?url` nên luôn khớp phiên bản thư viện).
  - **BẮT BUỘC truyền `wasmUrl`, `cMapUrl` + `cMapPacked`, `standardFontDataUrl`, `iccUrl` cho `getDocument()`** (cả giao diện lẫn Main). Từ PDF.js 5+, ảnh scan nén **JBIG2 và CCITT** chỉ giải mã được bằng `wasm/jbig2.wasm`; thiếu nó → PDF scan hiện **trang trắng**, PDF đã OCR lộ lớp chữ nhận dạng sai bên dưới (trông như **lỗi font**).
  - Giao diện lấy các file này từ `public/pdfjs/` — do `scripts/copy-pdfjs-assets.mjs` chép từ `node_modules/pdfjs-dist` (tự chạy qua `predev` / `prebuild`, không sửa tay). Main lấy qua `getNodeModulePath()` (đường dẫn dùng `/` và kết thúc bằng `/`).
- **Tách trang PDF:** `pdf-lib` (chỉ dùng ở Main Process để tách các trang scan gửi cho AI)
- **Ghi chú Markdown:** `react-markdown` + `remark-gfm`
- **Trợ lý AI:** Tìm kiếm từ khóa tiếng Việt cục bộ + Google Gemini REST API (tự dò model, nhớ model chạy tốt, tự đổi model khi gặp 404/429/500/503)

## Cấu trúc thư mục
```text
StudyFlow-MVP/
├── electron/
│   ├── ai.ts              # Tìm đoạn liên quan, gửi kèm ảnh/PDF scan/trang scan tách bằng pdf-lib (giới hạn 12 MB), gọi Gemini (tự dò/đổi model, timeout, lịch sử hội thoại), kiểm tra key
│   ├── database.ts        # SQLite + safeStorage; getSettings() (an toàn cho giao diện) vs getSettingsWithKey() (chỉ Main)
│   ├── documents.ts       # Lưu file, trích chữ PDF/TXT/MD (đọc được TXT mã Windows-1258), báo lỗi PDF hỏng/có mật khẩu
│   ├── main.ts            # Cửa sổ, single instance, chặn điều hướng, IPC, nhập nhiều file (lỗi từng file riêng)
│   └── preload.ts         # Cầu nối window.studyflow (+ getPathForFile cho kéo-thả)
├── public/
│   ├── pdfjs/             # (tự sinh) wasm, cmaps, standard_fonts, iccs của PDF.js
│   ├── studyflow-logo.jpg # Logo gốc StudyFlow
│   └── studyflow-icon.png # Biểu tượng cửa sổ & thanh tiêu đề
├── src/
│   ├── components/
│   │   ├── AiAssistantPanel.tsx   # Hỏi đáp AI 2 khung, gợi ý câu hỏi, trích dẫn bấm được, thêm vào ghi chú/sao chép
│   │   ├── ConfirmDialog.tsx      # Hộp thoại xác nhận riêng (KHÔNG dùng window.confirm — gây mất focus ô nhập trên Windows)
│   │   ├── DocumentsPanel.tsx     # Danh sách & trình xem tài liệu, zoom, điều hướng trang, kéo-thả file
│   │   ├── PdfPageCanvas.tsx      # Vẽ 1 trang PDF, chỉ khi ở gần vùng nhìn thấy (giải phóng bộ nhớ khi ở xa)
│   │   ├── MarkdownNotesPanel.tsx # Soạn ghi chú: thanh định dạng, phím tắt, tự lưu, xem đẹp
│   │   ├── PomodoroTimer.tsx      # Pomodoro theo mốc thời gian thật, tự chạy giờ nghỉ, cập nhật tiêu đề cửa sổ
│   │   ├── SettingsModal.tsx      # Nhập/Kiểm tra/Xóa Gemini API Key, chọn model
│   │   ├── Sidebar.tsx            # Danh sách môn học + nút "Mở thư mục dữ liệu" (để sao lưu)
│   │   ├── SubjectModal.tsx       # Tạo hoặc sửa môn học (Esc để đóng)
│   │   ├── TopBar.tsx             # Logo, môn đang mở, Pomodoro, Dark Mode, Cài đặt
│   │   └── WorkspaceShell.tsx     # Khung 2 cột kéo giãn, tab Ghi chú / Trợ lý AI (Ctrl+1 / Ctrl+2)
│   ├── styles/index.css   # Biến màu Light/Dark và toàn bộ giao diện
│   ├── types/
│   │   ├── electron.d.ts  # Kiểu dữ liệu cho cầu nối window.studyflow
│   │   └── studyflow.ts   # Subject, Note, DocumentItem, ChatMessage, AppSettings, ImportDocumentsResult, DocJumpRequest
│   ├── utils/formatAnswer.ts # Đổi câu trả lời AI thành Markdown
│   ├── App.tsx            # Quản lý trạng thái, thông báo (toast), xác nhận, chống cập nhật nhầm môn khi đổi môn
│   ├── main.tsx           # Điểm khởi chạy React
│   └── vite-env.d.ts
├── Mo-StudyFlow.bat       # Bấm đúp để mở app (tự kiểm tra Node.js, tự cài thư viện lần đầu)
├── Tao-File-Cai-Dat.bat   # Bấm đúp để tạo file cài đặt .exe (chạy npm run dist, bộ nhớ đệm ở ổ D, mở D:\StudyFlow\BoCaiDat)
├── build/installer.nsh    # Tùy chỉnh bộ cài: cài vào D:\StudyFlow\App, không giữ bản sao bộ cài ở ổ C
├── scripts/copy-pdfjs-assets.mjs # Chép bộ giải mã ảnh scan / font của PDF.js vào public/pdfjs (tự chạy)
├── package.json, tsconfig*.json, vite.config.ts
└── CLAUDE.md
```

## Kênh IPC chính (`window.studyflow`)
- `app:get-info`, `app:notify-break`, `app:open-data-folder`, `app:open-external`
- `subjects:list`, `subjects:create`, `subjects:update`, `subjects:delete`
- `notes:list-by-subject`, `notes:create` (title, content tùy chọn), `notes:update`, `notes:delete`
- `documents:list-by-subject`, `documents:pick-and-import`, `documents:import-paths` (kéo-thả), `documents:read-content`, `documents:delete` — nhập file trả về `{ imported, failed: [{ name, reason }] }`
- `settings:get` (không chứa key gốc), `settings:save` (trường bỏ trống = giữ nguyên; `clearApiKey: true` để xóa key), `settings:test-key`
- `ai:list-chat`, `ai:ask`, `ai:clear-chat`

## Quy ước quan trọng khi sửa code
- Không dùng `window.confirm` / `window.alert` trong giao diện → dùng `askConfirm()` trong `App.tsx` (ConfirmDialog).
- Không gửi Gemini API Key gốc sang giao diện; tiến trình chính lấy key bằng `getSettingsWithKey()`.
- Mọi thông báo cho người dùng viết bằng tiếng Việt đơn giản; lỗi hiển thị bằng `notify(text, 'error')`.
- Không đặt side-effect (âm thanh, thông báo) bên trong hàm cập nhật state của React (StrictMode sẽ gọi 2 lần).

## Lệnh thường dùng (trên Windows)
> Lưu ý: Nếu PowerShell chặn lệnh `npm`, hãy dùng `npm.cmd` hoặc bấm đúp file `Mo-StudyFlow.bat`.

- Cài thư viện: `npm.cmd install`
- Chạy ứng dụng chế độ phát triển: `npm.cmd run dev`
- Kiểm tra lỗi TypeScript: `npm.cmd run typecheck`
- Build kiểm tra đóng gói: `npm.cmd run build`
- Tạo file cài đặt `.exe`: `npm.cmd run dist` (hoặc bấm đúp `Tao-File-Cai-Dat.bat`). Muốn ra phiên bản mới thì tăng `"version"` trong `package.json` trước khi build. Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo lần đầu (bấm "More info" → "Run anyway").
- Chạy thử bản đã đóng gói mà không cài: `D:\StudyFlow\BoCaiDat\win-unpacked\StudyFlow.exe` (nhớ đặt `STUDYFLOW_USER_DATA` khi kiểm thử)

## Lưu code lên GitHub
- Kho công khai (từ 30/12/2026, để nộp bài): `https://github.com/MinhKhoa1804/StudyFlow` (nhánh `main`). Git & GitHub CLI cài ở `D:\Tools\Git` và `D:\Tools\GitHubCLI` (đã đăng nhập; commit dùng email noreply của GitHub).
- Đẩy bản mới: `git add -A` → `git commit -m "..."` → `git push`. `.gitignore` đã chặn `node_modules`, bản build, `public/pdfjs`, `.env*`, `*.db`.

- Máy mới tải code về: `Mo-StudyFlow.bat` → `npm run dev` → `predev` gọi `scripts/ensure-electron.mjs` để tự tải + giải nén Electron (npm mới có thể chặn script cài đặt, và `extract-zip` của Electron dừng giữa chừng trên Node.js 26).
- Bản nộp bài cho giảng viên: `D:\StudyFlow\NopBai\StudyFlow` (tài liệu hướng dẫn Word + link kho).

## Chạy thử không đụng dữ liệu thật (dành cho kiểm thử)
- `STUDYFLOW_USER_DATA=<thư mục>`: dùng thư mục dữ liệu riêng thay cho `D:\StudyFlow\Data` (dữ liệu thật — KHÔNG dùng khi kiểm thử).
- `STUDYFLOW_GEMINI_BASE=<url>`: trỏ Trợ lý AI tới máy chủ Gemini giả lập (mặc định là Google).
- Chạy Electron kèm `--remote-debugging-port=9222` để điều khiển giao diện tự động qua Chrome DevTools Protocol.

## Tiến độ xây dựng MVP
- [x] **Bước 1:** Khung ứng dụng chạy được trên Windows (Electron + React + Vite + TypeScript)
- [x] **Bước 2:** Quản lý môn học & ghi chú Markdown lưu bền vững vào SQLite
- [x] **Bước 3:** Tải/đọc file PDF & Text, cài đặt Gemini API Key và hỏi đáp AI có trích dẫn nguồn
- [x] **Bước 4:** Pomodoro, Dark Mode, trình xem PDF/Ảnh kéo di chuyển, thanh kéo giãn 2 khung, `safeStorage`
- [x] **Bước 5 (tối ưu & sửa lỗi):** trình xem PDF nhẹ cho file lớn, kéo-thả file, trích dẫn bấm được, thanh định dạng ghi chú, kiểm tra key, sửa lỗi link chiếm cửa sổ app, Pomodoro kêu 2 lần / chạy chậm khi thu nhỏ, hộp thoại xác nhận gây mất focus, câu trả lời AI hiện nhầm môn, mất dữ liệu khi mở 2 cửa sổ
- [x] **Bước 6:** Trợ lý AI đọc được ảnh chụp bài giảng và PDF scan (gửi file trực tiếp cho Gemini), kể cả các trang scan nằm lẫn trong PDF có chữ
- [x] **Bước 7:** Đóng gói thành file cài đặt `.exe` (electron-builder, ~86 MB)
- [x] **Bước 8 (v0.2.0):** sửa PDF scan hiện trang trắng / lộ chữ OCR sai (thiếu bộ giải mã JBIG2/CCITT của PDF.js); chuyển dữ liệu, app đã cài, bộ cài và bộ nhớ đệm build sang ổ D
- [x] **Bước 9 (v0.3.0):** nhớ vị trí đọc + zoom của từng tài liệu (canh lại vài lần trong ~1 giây đầu vì trang PDF còn đổi kích thước khi vẽ; dừng ngay khi người dùng tự cuộn)

## Ý tưởng nâng cấp tiếp theo
- Ký số (code signing) bộ cài để Windows không cảnh báo SmartScreen.
- Tự động cập nhật phiên bản mới (`electron-updater`).
