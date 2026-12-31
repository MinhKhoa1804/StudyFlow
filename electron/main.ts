import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  shell,
} from 'electron';
import fs from 'fs';
import path from 'path';
import {
  askAiWithDocuments,
  checkAiKey,
  PreviousTurn,
  searchRelevantChunks,
  VisualDocument,
} from './ai';
import {
  AnnotationRecord,
  clearChatMessages,
  createNote,
  createSubject,
  CreateSubjectPayload,
  deleteAnnotation,
  deleteDocument,
  deleteNote,
  deleteSubject,
  DocumentRecord,
  flushDatabase,
  getAiConfigWithKey,
  getDatabasePath,
  getDocumentForRead,
  getSettings,
  getSubjectById,
  initDatabase,
  insertChatMessage,
  insertDocument,
  listAnnotations,
  listChatMessages,
  listChunksBySubject,
  listDocumentsBySubject,
  listNotesBySubject,
  listTextPageNumbers,
  listSubjects,
  reorderDocuments,
  saveAnnotation,
  saveSettings,
  SaveSettingsPayload,
  updateNote,
  UpdateNotePayload,
  updateSubject,
  UpdateSubjectPayload,
} from './database';
import {
  copyAndExtractDocument,
  getPagedPdfPath,
  readStoredDocumentContent,
} from './documents';
import { isAiProviderId } from './providers/types';

const isDev = process.argv.includes('--dev');
const DEV_URL = 'http://localhost:5173';
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/**
 * Nơi lưu MỌI dữ liệu của StudyFlow (môn học, ghi chú, tài liệu tải lên, key, bộ nhớ đệm):
 * 1. STUDYFLOW_USER_DATA (chỉ dùng khi chạy thử, không đụng dữ liệu thật)
 * 2. D:\StudyFlow\Data nếu máy có ổ D (ổ C của người dùng gần đầy)
 * 3. %APPDATA%\studyflow-mvp nếu không có ổ D
 * Bản cài đặt (.exe) và bản chạy bằng Mo-StudyFlow.bat dùng CHUNG thư mục này.
 */
const D_DRIVE_DATA_DIR = 'D:\\StudyFlow\\Data';

function resolveDataDir(): string {
  if (process.env.STUDYFLOW_USER_DATA) return process.env.STUDYFLOW_USER_DATA;
  if (process.platform === 'win32' && fs.existsSync('D:\\')) return D_DRIVE_DATA_DIR;
  return path.join(app.getPath('appData'), 'studyflow-mvp');
}

const dataDir = resolveDataDir();
fs.mkdirSync(dataDir, { recursive: true });
app.setPath('userData', dataDir);
app.setPath('sessionData', dataDir);
app.setPath('crashDumps', path.join(dataDir, 'Crashpad'));
app.setAppLogsPath(path.join(dataDir, 'logs'));

// Cần cho thông báo Windows (hết giờ Pomodoro) hiện đúng tên & biểu tượng StudyFlow
if (process.platform === 'win32') {
  app.setAppUserModelId('com.studyflow.app');
}

let mainWindowRef: BrowserWindow | null = null;

// Chỉ cho chạy 1 cửa sổ StudyFlow: 2 cửa sổ cùng lúc sẽ ghi đè dữ liệu của nhau
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });
}

function focusMainWindow(): void {
  if (!mainWindowRef) return;
  if (mainWindowRef.isMinimized()) mainWindowRef.restore();
  mainWindowRef.show();
  mainWindowRef.focus();
}

function isSafeExternalUrl(url: string): boolean {
  return /^(https?:|mailto:)/i.test(url);
}

function createMainWindow(): BrowserWindow {
  const iconPath = isDev
    ? path.join(__dirname, '../public/studyflow-icon.png')
    : path.join(__dirname, '../dist/studyflow-icon.png');

  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    title: 'StudyFlow',
    icon: iconPath,
    backgroundColor: '#F8FAFC',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Đồng hồ Pomodoro vẫn chạy đúng giờ khi thu nhỏ cửa sổ
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Bấm link trong ghi chú / câu trả lời AI → mở bằng trình duyệt,
  // KHÔNG để cửa sổ app bị chuyển sang trang web khác (mất giao diện)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const appOrigin = isDev ? DEV_URL : 'file://';
    if (url.startsWith(appOrigin)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    if (mainWindowRef === mainWindow) mainWindowRef = null;
  });

  mainWindowRef = mainWindow;
  return mainWindow;
}

type ImportResult = {
  imported: DocumentRecord[];
  failed: { name: string; reason: string }[];
};

/** Nhập từng file riêng lẻ: 1 file lỗi không làm hỏng các file còn lại. */
async function importDocumentFiles(
  subjectId: string,
  filePaths: string[]
): Promise<ImportResult> {
  if (!getSubjectById(subjectId)) {
    throw new Error('Không tìm thấy môn học đang chọn.');
  }
  const result: ImportResult = { imported: [], failed: [] };
  for (const filePath of filePaths) {
    try {
      const extracted = await copyAndExtractDocument(subjectId, filePath);
      result.imported.push(insertDocument(subjectId, extracted));
    } catch (err) {
      result.failed.push({
        name: path.basename(filePath),
        reason: err instanceof Error ? err.message : 'Lỗi không xác định.',
      });
    }
  }
  return result;
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:get-info', () => ({
    appName: 'StudyFlow',
    version: app.getVersion(),
    platform: process.platform,
    dbPath: getDatabasePath(),
  }));

  ipcMain.handle('app:notify-break', (_event, title: string, body: string) => {
    const win = mainWindowRef;
    if (win && !win.isFocused()) {
      win.flashFrame(true); // nhấp nháy biểu tượng trên thanh Taskbar
      win.once('focus', () => win.flashFrame(false));
    }
    if (Notification.isSupported()) {
      const notification = new Notification({ title, body, silent: true });
      notification.on('click', () => focusMainWindow());
      notification.show();
    }
  });

  ipcMain.handle('app:open-data-folder', async () => {
    const error = await shell.openPath(app.getPath('userData'));
    if (error) throw new Error(error);
  });

  ipcMain.handle('app:open-external', async (_event, url: string) => {
    if (typeof url === 'string' && isSafeExternalUrl(url)) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('subjects:list', () => listSubjects());
  ipcMain.handle('subjects:create', (_event, payload: CreateSubjectPayload) =>
    createSubject(payload)
  );
  ipcMain.handle(
    'subjects:update',
    (_event, id: string, payload: UpdateSubjectPayload) => updateSubject(id, payload)
  );
  ipcMain.handle('subjects:delete', (_event, id: string) => {
    deleteSubject(id);
  });

  ipcMain.handle('notes:list-by-subject', (_event, subjectId: string) =>
    listNotesBySubject(subjectId)
  );
  ipcMain.handle(
    'notes:create',
    (
      _event,
      subjectId: string,
      title?: string,
      content?: string,
      documentId?: string | null
    ) => createNote(subjectId, title, content, documentId ?? null)
  );
  ipcMain.handle(
    'notes:update',
    (_event, id: string, payload: UpdateNotePayload) => updateNote(id, payload)
  );
  ipcMain.handle('notes:delete', (_event, id: string) => {
    deleteNote(id);
  });

  ipcMain.handle('documents:list-by-subject', (_event, subjectId: string) =>
    listDocumentsBySubject(subjectId)
  );

  ipcMain.handle('documents:pick-and-import', async (_event, subjectId: string) => {
    const dialogOptions: Electron.OpenDialogOptions = {
      title: 'Chọn tài liệu hoặc hình ảnh học tập',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Tài liệu & Hình ảnh (PDF, Word, PNG, JPG, TXT, MD)',
          extensions: ['pdf', 'docx', 'doc', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'md'],
        },
      ],
    };

    const result = mainWindowRef
      ? await dialog.showOpenDialog(mainWindowRef, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return { imported: [], failed: [] } satisfies ImportResult;
    }
    return importDocumentFiles(subjectId, result.filePaths);
  });

  // Kéo-thả file từ File Explorer vào khung tài liệu
  ipcMain.handle(
    'documents:import-paths',
    async (_event, subjectId: string, filePaths: string[]) => {
      const clean = (Array.isArray(filePaths) ? filePaths : []).filter(
        (p) => typeof p === 'string' && p.length > 0
      );
      return importDocumentFiles(subjectId, clean);
    }
  );

  ipcMain.handle('documents:read-content', (_event, docId: string) => {
    const doc = getDocumentForRead(docId);
    if (!doc) return null;
    return readStoredDocumentContent(doc);
  });

  // Kéo-thả đổi thứ tự tài liệu trong môn
  ipcMain.handle(
    'documents:reorder',
    (_event, subjectId: string, orderedIds: string[]) => {
      reorderDocuments(subjectId, Array.isArray(orderedIds) ? orderedIds : []);
    }
  );

  ipcMain.handle('documents:delete', (_event, docId: string) => {
    deleteDocument(docId);
  });

  ipcMain.handle('annotations:list-by-document', (_event, docId: string) =>
    listAnnotations(docId)
  );
  ipcMain.handle('annotations:save', (_event, item: AnnotationRecord) => {
    saveAnnotation(item);
  });
  ipcMain.handle('annotations:delete', (_event, id: string) => {
    deleteAnnotation(id);
  });

  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:save', (_event, settings: SaveSettingsPayload) =>
    saveSettings(settings ?? {})
  );
  // Kiểm tra khóa (bỏ trống = khóa đã lưu) và trả về danh sách model mới nhất của hãng đó
  ipcMain.handle('settings:check-key', async (_event, provider: unknown, apiKey?: string) => {
    if (!isAiProviderId(provider)) throw new Error('Hãng AI này chưa được hỗ trợ.');
    return checkAiKey(provider, apiKey?.trim() || getAiConfigWithKey(provider).apiKey);
  });

  ipcMain.handle('ai:list-chat', (_event, subjectId: string) =>
    listChatMessages(subjectId)
  );

  // documentId = null → phiên chung, tra cứu mọi tài liệu của môn.
  // Có documentId → phiên riêng: chỉ đọc đúng tài liệu đó (đỡ lẫn và gửi ít dữ liệu hơn).
  ipcMain.handle('ai:ask', async (
    _event,
    subjectId: string,
    question: string,
    documentId: string | null = null
  ) => {
    const subject = getSubjectById(subjectId);
    if (!subject) {
      throw new Error('Không tìm thấy môn học đang chọn.');
    }

    const config = getAiConfigWithKey();
    const docs = listDocumentsBySubject(subjectId).filter(
      (doc) => documentId === null || doc.id === documentId
    );
    if (documentId !== null && docs.length === 0) {
      throw new Error('Tài liệu này không còn trong môn học.');
    }
    const allChunks = listChunksBySubject(subjectId, documentId);
    const relevantChunks = searchRelevantChunks(question, allChunks, 6);
    const history: PreviousTurn[] = listChatMessages(subjectId)
      .filter((m) => m.documentId === documentId)
      .slice(-3)
      .map((m) => ({ question: m.question, answer: m.answer }));

    // Ảnh, PDF scan và các trang scan nằm lẫn trong PDF có chữ → gửi file cho AI tự đọc
    const visualDocuments: VisualDocument[] = [];
    for (const doc of docs) {
      const ext = doc.ext.toLowerCase();
      const isImage = IMAGE_EXTENSIONS.has(ext);
      const stored = getDocumentForRead(doc.id);
      if (!stored) continue;
      const pdfPath = getPagedPdfPath(stored); // PDF, hoặc bản PDF đổi từ Word
      if (!isImage && !pdfPath) continue;

      let scanPages: number[] | undefined;
      if (pdfPath) {
        const textPages = new Set(listTextPageNumbers(doc.id));
        const missing: number[] = [];
        for (let page = 1; page <= stored.pageCount; page += 1) {
          if (!textPages.has(page)) missing.push(page);
        }
        if (missing.length === 0) continue; // PDF toàn chữ → đã có trong đoạn trích
        // Thiếu chữ ở mọi trang → gửi nguyên file; chỉ thiếu vài trang → chỉ gửi các trang đó
        scanPages = missing.length < stored.pageCount ? missing : undefined;
      }

      visualDocuments.push({
        name: stored.name,
        ext: pdfPath ? '.pdf' : ext,
        filePath: pdfPath ?? stored.filePath,
        pageCount: stored.pageCount,
        scanPages,
      });
    }

    const answer = await askAiWithDocuments({
      ...config,
      subjectName: subject.name,
      focusDocumentName: documentId === null ? undefined : docs[0].name,
      question,
      hasAnyDocuments: docs.length > 0,
      relevantChunks,
      visualDocuments,
      history,
    });

    return insertChatMessage(subjectId, question.trim(), answer, documentId);
  });

  ipcMain.handle(
    'ai:clear-chat',
    (_event, subjectId: string, documentId: string | null = null) => {
      clearChatMessages(subjectId, documentId);
    }
  );
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    try {
      await initDatabase();
    } catch (err) {
      dialog.showErrorBox(
        'StudyFlow không mở được dữ liệu',
        `Không đọc được file dữ liệu StudyFlow.\n\nChi tiết: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      app.quit();
      return;
    }
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
}

// Ghi chắc chắn mọi thay đổi đang chờ xuống ổ đĩa trước khi thoát
app.on('before-quit', () => {
  try {
    flushDatabase();
  } catch (err) {
    console.error('[StudyFlow] Lỗi khi lưu dữ liệu lúc thoát:', err);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
