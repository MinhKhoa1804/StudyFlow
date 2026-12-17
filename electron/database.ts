import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import initSqlJs, { Database, SqlJsStatic } from 'sql.js';
import type { AiAnswerResult, SearchableChunk } from './ai';
import {
  ImportedDocumentData,
  getNodeModulePath,
  removeStoredFile,
  removeSubjectDocumentsDir,
} from './documents';

export interface SubjectRecord {
  id: string;
  name: string;
  color: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface NoteRecord {
  id: string;
  subjectId: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSubjectPayload {
  name: string;
  color: string;
  description: string;
}

export interface UpdateSubjectPayload {
  name: string;
  color: string;
  description: string;
}

export interface UpdateNotePayload {
  title?: string;
  content?: string;
}

export interface DocumentRecord {
  id: string;
  subjectId: string;
  name: string;
  ext: string;
  pageCount: number;
  hasText: boolean;
  createdAt: string;
}

export interface StoredDocumentFile {
  id: string;
  name: string;
  ext: string;
  filePath: string;
  pageCount: number;
}

export interface ChatMessageRecord {
  id: string;
  subjectId: string;
  question: string;
  answer: AiAnswerResult;
  createdAt: string;
}

/** Cài đặt gửi sang giao diện — KHÔNG chứa API Key gốc, chỉ bản che. */
export interface AppSettingsRecord {
  hasApiKey: boolean;
  maskedApiKey: string;
  keySource: 'saved' | 'env' | 'none';
  geminiModel: string;
  theme: 'light' | 'dark';
}

/** Trường nào bỏ trống (undefined) thì giữ nguyên giá trị cũ. */
export interface SaveSettingsPayload {
  geminiApiKey?: string;
  clearApiKey?: boolean;
  geminiModel?: string;
  theme?: 'light' | 'dark';
}

let sqlJs: SqlJsStatic | null = null;
let db: Database | null = null;
let dbFilePath = '';
let persistTimer: NodeJS.Timeout | null = null;

function getDb(): Database {
  if (!db) {
    throw new Error('Cơ sở dữ liệu StudyFlow chưa được khởi tạo.');
  }
  return db;
}

function nowIso(): string {
  return new Date().toISOString();
}

function writeDatabaseFile(): void {
  const database = getDb();
  const buffer = Buffer.from(database.export());
  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tempPath = `${dbFilePath}.tmp`;
  fs.writeFileSync(tempPath, buffer);
  try {
    fs.renameSync(tempPath, dbFilePath);
  } catch {
    // Windows đôi khi khóa file (phần mềm diệt virus, OneDrive...) → ghi đè trực tiếp
    fs.writeFileSync(dbFilePath, buffer);
    fs.rmSync(tempPath, { force: true });
  }
}

/**
 * Hẹn ghi dữ liệu xuống ổ đĩa sau 400ms. Gõ ghi chú liên tục chỉ ghi file 1 lần
 * thay vì mỗi lần gõ phím (file DB có thể rất lớn khi chứa nhiều tài liệu).
 */
function persistDatabase(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      writeDatabaseFile();
    } catch (err) {
      console.error('[StudyFlow] Không ghi được cơ sở dữ liệu:', err);
    }
  }, 400);
}

/** Ghi ngay mọi thay đổi đang chờ (gọi khi đóng app). */
export function flushDatabase(): void {
  if (!db) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  writeDatabaseFile();
}

function queryAll<T>(sql: string, params: (string | number | null)[] = []): T[] {
  const stmt = getDb().prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as unknown as T);
  }
  stmt.free();
  return rows;
}

function runExec(sql: string, params: (string | number | null)[] = []): void {
  getDb().run(sql, params);
}

function createSchema(): void {
  getDb().exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      name TEXT NOT NULL,
      ext TEXT NOT NULL,
      file_path TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      content TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      question TEXT NOT NULL,
      answer_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );
  `);
}

function seedInitialDataIfNeeded(): void {
  const metaRows = queryAll<{ value: string }>(
    `SELECT value FROM app_meta WHERE key = 'initial_seeded'`
  );
  if (metaRows.length > 0) {
    return;
  }

  const existingSubjects = queryAll<{ id: string }>(`SELECT id FROM subjects LIMIT 1`);
  if (existingSubjects.length === 0) {
    const timestamp = nowIso();
    const samples = [
      {
        id: crypto.randomUUID(),
        name: 'Giải tích 1',
        color: '#163A6B',
        description: 'Giới hạn, đạo hàm, tích phân và chuỗi số.',
        noteTitle: 'Tóm tắt chương 1',
        noteContent:
          '# Giải tích 1 - Ghi chú\n\n- Quy tắc L’Hôpital dùng cho dạng vô định `0/0` hoặc `∞/∞`.\n- Nhớ kiểm tra điều kiện liên tục trước khi lấy đạo hàm.\n\n> Mẹo: Bạn có thể sửa trực tiếp ghi chú này — mọi thay đổi sẽ tự động lưu!',
      },
      {
        id: crypto.randomUUID(),
        name: 'Lập trình C++',
        color: '#0D9488',
        description: 'Cấu trúc dữ liệu, con trỏ và hướng đối tượng.',
        noteTitle: 'Ghi chú ôn tập',
        noteContent:
          '# Lập trình C++\n\n- Phân biệt tham trị (`int x`) và tham chiếu (`int& x`).\n- Ưu tiên dùng `std::vector` thay cho mảng cấp phát động thủ công.',
      },
    ];

    for (const item of samples) {
      runExec(
        `INSERT INTO subjects (id, name, color, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [item.id, item.name, item.color, item.description, timestamp, timestamp]
      );
      runExec(
        `INSERT INTO notes (id, subject_id, title, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          item.id,
          item.noteTitle,
          item.noteContent,
          timestamp,
          timestamp,
        ]
      );
    }
  }

  runExec(
    `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seeded', '1')`
  );
  writeDatabaseFile();
}

export function getDatabasePath(): string {
  return dbFilePath;
}

export async function initDatabase(): Promise<void> {
  if (db) return;

  dbFilePath = path.join(app.getPath('userData'), 'studyflow.db');
  const wasmDir = getNodeModulePath('sql.js', 'dist');

  sqlJs = await initSqlJs({
    locateFile: (file: string) => path.join(wasmDir, file),
  });

  if (fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath);
    db = new sqlJs.Database(fileBuffer);
  } else {
    db = new sqlJs.Database();
  }

  createSchema();
  seedInitialDataIfNeeded();
}

export function listSubjects(): SubjectRecord[] {
  return queryAll<SubjectRecord>(
    `SELECT
       id,
       name,
       color,
       description,
       created_at AS createdAt,
       updated_at AS updatedAt
     FROM subjects
     ORDER BY created_at ASC`
  );
}

export function createSubject(payload: CreateSubjectPayload): SubjectRecord {
  const name = payload.name.trim();
  if (!name) {
    throw new Error('Tên môn học không được để trống.');
  }

  const id = crypto.randomUUID();
  const timestamp = nowIso();
  const color = payload.color || '#163A6B';
  const description = payload.description.trim();

  runExec(
    `INSERT INTO subjects (id, name, color, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, name, color, description, timestamp, timestamp]
  );

  // Tạo sẵn 1 ghi chú mở đầu cho môn mới
  runExec(
    `INSERT INTO notes (id, subject_id, title, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      id,
      'Ghi chú chung',
      `# ${name}\n\nBắt đầu ghi chú bài học của bạn tại đây...\n`,
      timestamp,
      timestamp,
    ]
  );

  persistDatabase();

  return {
    id,
    name,
    color,
    description,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function updateSubject(
  id: string,
  payload: UpdateSubjectPayload
): SubjectRecord | null {
  const name = payload.name.trim();
  if (!name) {
    throw new Error('Tên môn học không được để trống.');
  }

  const timestamp = nowIso();
  runExec(
    `UPDATE subjects
     SET name = ?, color = ?, description = ?, updated_at = ?
     WHERE id = ?`,
    [name, payload.color || '#163A6B', payload.description.trim(), timestamp, id]
  );
  persistDatabase();

  const rows = queryAll<SubjectRecord>(
    `SELECT
       id,
       name,
       color,
       description,
       created_at AS createdAt,
       updated_at AS updatedAt
     FROM subjects
     WHERE id = ?`,
    [id]
  );
  return rows[0] ?? null;
}

export function deleteSubject(id: string): void {
  runExec(`DELETE FROM subjects WHERE id = ?`, [id]);
  flushDatabase();
  removeSubjectDocumentsDir(id);
}

export function getSubjectById(id: string): SubjectRecord | null {
  const rows = queryAll<SubjectRecord>(
    `SELECT
       id,
       name,
       color,
       description,
       created_at AS createdAt,
       updated_at AS updatedAt
     FROM subjects
     WHERE id = ?`,
    [id]
  );
  return rows[0] ?? null;
}

export function listNotesBySubject(subjectId: string): NoteRecord[] {
  return queryAll<NoteRecord>(
    `SELECT
       id,
       subject_id AS subjectId,
       title,
       content,
       created_at AS createdAt,
       updated_at AS updatedAt
     FROM notes
     WHERE subject_id = ?
     ORDER BY created_at ASC`,
    [subjectId]
  );
}

export function createNote(
  subjectId: string,
  title = 'Ghi chú mới',
  content?: string
): NoteRecord {
  const cleanTitle = (title ?? '').trim() || 'Ghi chú mới';
  const body = typeof content === 'string' ? content : `# ${cleanTitle}\n\n`;
  const id = crypto.randomUUID();
  const timestamp = nowIso();

  runExec(
    `INSERT INTO notes (id, subject_id, title, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, subjectId, cleanTitle, body, timestamp, timestamp]
  );
  persistDatabase();

  return {
    id,
    subjectId,
    title: cleanTitle,
    content: body,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function updateNote(
  id: string,
  payload: UpdateNotePayload
): NoteRecord | null {
  const existing = queryAll<NoteRecord>(
    `SELECT
       id,
       subject_id AS subjectId,
       title,
       content,
       created_at AS createdAt,
       updated_at AS updatedAt
     FROM notes
     WHERE id = ?`,
    [id]
  )[0];

  if (!existing) return null;

  const nextTitle =
    payload.title !== undefined
      ? payload.title.trim() || existing.title
      : existing.title;
  const nextContent =
    payload.content !== undefined ? payload.content : existing.content;
  const timestamp = nowIso();

  runExec(
    `UPDATE notes
     SET title = ?, content = ?, updated_at = ?
     WHERE id = ?`,
    [nextTitle, nextContent, timestamp, id]
  );
  persistDatabase();

  return {
    ...existing,
    title: nextTitle,
    content: nextContent,
    updatedAt: timestamp,
  };
}

export function deleteNote(id: string): void {
  runExec(`DELETE FROM notes WHERE id = ?`, [id]);
  persistDatabase();
}

export function listDocumentsBySubject(subjectId: string): DocumentRecord[] {
  const rows = queryAll<{
    id: string;
    subjectId: string;
    name: string;
    ext: string;
    pageCount: number;
    chunkCount: number;
    createdAt: string;
  }>(
    `SELECT
       d.id,
       d.subject_id AS subjectId,
       d.name,
       d.ext,
       d.page_count AS pageCount,
       (SELECT COUNT(*) FROM document_chunks c WHERE c.document_id = d.id) AS chunkCount,
       d.created_at AS createdAt
     FROM documents d
     WHERE d.subject_id = ?
     ORDER BY d.created_at DESC`,
    [subjectId]
  );

  return rows.map((row) => ({
    id: row.id,
    subjectId: row.subjectId,
    name: row.name,
    ext: row.ext,
    pageCount: Number(row.pageCount),
    hasText: Number(row.chunkCount) > 0,
    createdAt: row.createdAt,
  }));
}

export function insertDocument(
  subjectId: string,
  imported: ImportedDocumentData
): DocumentRecord {
  const timestamp = nowIso();
  runExec(
    `INSERT INTO documents (id, subject_id, name, ext, file_path, page_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      imported.id,
      subjectId,
      imported.name,
      imported.ext,
      imported.filePath,
      imported.pageCount,
      timestamp,
    ]
  );

  for (const chunk of imported.chunks) {
    runExec(
      `INSERT INTO document_chunks (id, document_id, subject_id, page_number, content)
       VALUES (?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        imported.id,
        subjectId,
        chunk.pageNumber,
        chunk.content,
      ]
    );
  }

  flushDatabase();

  return {
    id: imported.id,
    subjectId,
    name: imported.name,
    ext: imported.ext,
    pageCount: imported.pageCount,
    hasText: imported.hasText,
    createdAt: timestamp,
  };
}

export function getDocumentForRead(docId: string): StoredDocumentFile | null {
  const rows = queryAll<StoredDocumentFile>(
    `SELECT
       id,
       name,
       ext,
       file_path AS filePath,
       page_count AS pageCount
     FROM documents
     WHERE id = ?`,
    [docId]
  );
  return rows[0] ?? null;
}

export function deleteDocument(docId: string): void {
  const existing = getDocumentForRead(docId);
  runExec(`DELETE FROM documents WHERE id = ?`, [docId]);
  flushDatabase();
  if (existing) {
    removeStoredFile(existing.filePath);
  }
}

/**
 * Số các trang PDF có chữ thật sự (đủ dài, không chỉ là số trang / tiêu đề chạy).
 * Trang còn lại nhiều khả năng là trang scan hoặc trang hình vẽ.
 */
export function listTextPageNumbers(docId: string, minChars = 40): number[] {
  return queryAll<{ pageNumber: number }>(
    `SELECT page_number AS pageNumber
     FROM document_chunks
     WHERE document_id = ? AND LENGTH(content) >= ?`,
    [docId, minChars]
  ).map((row) => Number(row.pageNumber));
}

export function listChunksBySubject(subjectId: string): SearchableChunk[] {
  return queryAll<SearchableChunk>(
    `SELECT
       d.name AS documentName,
       c.page_number AS pageNumber,
       c.content AS content
     FROM document_chunks c
     INNER JOIN documents d ON d.id = c.document_id
     WHERE c.subject_id = ?
     ORDER BY d.created_at ASC, c.page_number ASC`,
    [subjectId]
  );
}

function readEnvLocalApiKey(): string {
  const candidates = [
    path.join(app.getAppPath(), '.env.local'),
    path.join(process.cwd(), '.env.local'),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const match = content.match(/^\s*GEMINI_API_KEY\s*=\s*(.+)\s*$/m);
      if (match?.[1]) {
        return match[1].trim().replace(/^['"]|['"]$/g, '');
      }
    } catch {
      // ignore malformed env file
    }
  }
  return '';
}

function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 10) return '••••••';
  return `${key.slice(0, 5)}••••••${key.slice(-4)}`;
}

/** Cài đặt an toàn để gửi sang giao diện (không lộ khóa API gốc). */
export function getSettings(): AppSettingsRecord {
  const full = getSettingsWithKey();
  return {
    hasApiKey: Boolean(full.geminiApiKey),
    maskedApiKey: maskApiKey(full.geminiApiKey),
    keySource: full.keySource,
    geminiModel: full.geminiModel,
    theme: full.theme,
  };
}

/** Chỉ dùng trong tiến trình chính (gọi Gemini). */
export function getSettingsWithKey(): {
  geminiApiKey: string;
  geminiModel: string;
  theme: 'light' | 'dark';
  keySource: 'saved' | 'env' | 'none';
} {
  const rows = queryAll<{ key: string; value: string }>(
    `SELECT key, value FROM app_meta
     WHERE key IN ('gemini_api_key', 'gemini_api_key_enc', 'gemini_model', 'theme')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));

  let geminiApiKey = '';
  let keySource: 'saved' | 'env' | 'none' = 'none';

  const encrypted = map.get('gemini_api_key_enc');
  if (encrypted && safeStorage.isEncryptionAvailable()) {
    try {
      geminiApiKey = safeStorage.decryptString(Buffer.from(encrypted, 'base64')).trim();
      if (geminiApiKey) keySource = 'saved';
    } catch {
      geminiApiKey = '';
    }
  }

  if (!geminiApiKey) {
    const legacyPlain = (map.get('gemini_api_key') ?? '').trim();
    if (legacyPlain) {
      geminiApiKey = legacyPlain;
      keySource = 'saved';
      // Tự động nâng cấp sang lưu mã hóa theo tài khoản Windows
      if (safeStorage.isEncryptionAvailable()) {
        const cipher = safeStorage.encryptString(legacyPlain).toString('base64');
        runExec(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('gemini_api_key_enc', ?)`,
          [cipher]
        );
        runExec(`DELETE FROM app_meta WHERE key = 'gemini_api_key'`);
        persistDatabase();
      }
    }
  }

  if (!geminiApiKey) {
    const envKey = readEnvLocalApiKey();
    if (envKey) {
      geminiApiKey = envKey;
      keySource = 'env';
    }
  }

  const theme = map.get('theme') === 'dark' ? 'dark' : 'light';

  return {
    geminiApiKey,
    geminiModel: map.get('gemini_model') ?? 'auto',
    theme,
    keySource,
  };
}

export function saveSettings(settings: SaveSettingsPayload): AppSettingsRecord {
  const cleanKey = (settings.geminiApiKey ?? '').trim();

  if (settings.clearApiKey) {
    runExec(`DELETE FROM app_meta WHERE key IN ('gemini_api_key', 'gemini_api_key_enc')`);
  } else if (cleanKey) {
    if (safeStorage.isEncryptionAvailable()) {
      const cipher = safeStorage.encryptString(cleanKey).toString('base64');
      runExec(
        `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('gemini_api_key_enc', ?)`,
        [cipher]
      );
      runExec(`DELETE FROM app_meta WHERE key = 'gemini_api_key'`);
    } else {
      runExec(
        `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('gemini_api_key', ?)`,
        [cleanKey]
      );
    }
  }

  if (settings.geminiModel !== undefined) {
    runExec(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('gemini_model', ?)`,
      [settings.geminiModel.trim() || 'auto']
    );
  }

  if (settings.theme === 'light' || settings.theme === 'dark') {
    runExec(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('theme', ?)`,
      [settings.theme]
    );
  }

  persistDatabase();
  return getSettings();
}

export function listChatMessages(subjectId: string): ChatMessageRecord[] {
  const rows = queryAll<{
    id: string;
    subjectId: string;
    question: string;
    answerJson: string;
    createdAt: string;
  }>(
    `SELECT
       id,
       subject_id AS subjectId,
       question,
       answer_json AS answerJson,
       created_at AS createdAt
     FROM chat_messages
     WHERE subject_id = ?
     ORDER BY created_at ASC`,
    [subjectId]
  );

  return rows.map((row) => {
    let answer: AiAnswerResult;
    try {
      answer = JSON.parse(row.answerJson) as AiAnswerResult;
    } catch {
      answer = {
        foundInDocuments: false,
        fromDocuments: 'Câu trả lời này bị lỗi dữ liệu và không hiển thị được.',
        citations: [],
        aiExplanation: '',
      };
    }
    return {
      id: row.id,
      subjectId: row.subjectId,
      question: row.question,
      answer: {
        foundInDocuments: Boolean(answer.foundInDocuments),
        fromDocuments: answer.fromDocuments ?? '',
        citations: Array.isArray(answer.citations) ? answer.citations : [],
        aiExplanation: answer.aiExplanation ?? '',
      },
      createdAt: row.createdAt,
    };
  });
}

export function insertChatMessage(
  subjectId: string,
  question: string,
  answer: AiAnswerResult
): ChatMessageRecord {
  const id = crypto.randomUUID();
  const timestamp = nowIso();
  runExec(
    `INSERT INTO chat_messages (id, subject_id, question, answer_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [id, subjectId, question, JSON.stringify(answer), timestamp]
  );
  persistDatabase();

  return {
    id,
    subjectId,
    question,
    answer,
    createdAt: timestamp,
  };
}

export function clearChatMessages(subjectId: string): void {
  runExec(`DELETE FROM chat_messages WHERE subject_id = ?`, [subjectId]);
  persistDatabase();
}
