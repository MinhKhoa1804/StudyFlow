import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import initSqlJs, { Database, SqlJsStatic } from 'sql.js';
import type { AiAnswerResult, SearchableChunk } from './ai';
import { AI_PROVIDER_IDS, AiProviderId, isAiProviderId } from './providers/types';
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
  /** null = ghi chú chung của cả môn; có giá trị = ghi chú riêng của 1 tài liệu. */
  documentId: string | null;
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
  /** Chuyển ghi chú sang tài liệu khác (null = ra phần chung của cả môn). */
  documentId?: string | null;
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
  /** null = phiên hỏi đáp chung của cả môn; có giá trị = phiên riêng của 1 tài liệu. */
  documentId: string | null;
  question: string;
  answer: AiAnswerResult;
  createdAt: string;
}

export type AnnotationKind = 'highlight' | 'underline' | 'marker' | 'pen' | 'note';

/** Mọi tọa độ tính theo tỷ lệ của trang (0–1) nên phóng to / thu nhỏ vẫn đúng chỗ. */
export interface AnnotationData {
  rects?: { x: number; y: number; w: number; h: number }[];
  points?: [number, number][];
  width?: number;
  text?: string;
}

/** Một đánh dấu người dùng vẽ trên tài liệu (tô màu, gạch chân, bút vẽ, giấy nhớ). */
export interface AnnotationRecord {
  id: string;
  documentId: string;
  page: number;
  kind: AnnotationKind;
  color: string;
  data: AnnotationData;
}

type KeySource = 'saved' | 'env' | 'none';

/** Cài đặt gửi sang giao diện — KHÔNG chứa API Key gốc, chỉ bản che. */
export interface AppSettingsRecord {
  aiProvider: AiProviderId;
  providers: Record<
    AiProviderId,
    { hasApiKey: boolean; maskedApiKey: string; keySource: KeySource; model: string }
  >;
  theme: 'light' | 'dark';
}

/** Trường nào bỏ trống (undefined) thì giữ nguyên giá trị cũ. */
export interface SaveSettingsPayload {
  /** Hãng AI đang dùng; apiKey / clearApiKey / model bên dưới là của hãng này. */
  aiProvider?: AiProviderId;
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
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

    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      kind TEXT NOT NULL,
      color TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );
  `);
}

function hasColumn(table: string, column: string): boolean {
  return queryAll<{ name: string }>(`PRAGMA table_info(${table})`).some(
    (row) => row.name === column
  );
}

/**
 * Nâng cấp dữ liệu từ bản cũ (v0.3 trở về trước):
 * - documents.sort_order: thứ tự tài liệu do người dùng kéo-thả.
 * - notes / chat_messages.document_id: ghi chú & phiên hỏi AI riêng của từng tài liệu.
 *   Dữ liệu cũ có document_id = NULL → nằm ở phần "Cả môn", không mất gì.
 * Xóa tài liệu: ghi chú riêng chuyển về "Cả môn" (SET NULL), phiên hỏi AI xóa theo (CASCADE).
 */
function migrateSchema(): void {
  const needsOrder = !hasColumn('documents', 'sort_order');
  const needsNoteDoc = !hasColumn('notes', 'document_id');
  const needsChatDoc = !hasColumn('chat_messages', 'document_id');
  if (!needsOrder && !needsNoteDoc && !needsChatDoc) return;

  // Giữ 1 bản sao dữ liệu trước khi nâng cấp, phòng khi có sự cố
  const backupPath = `${dbFilePath}.truoc-v0.4`;
  if (fs.existsSync(dbFilePath) && !fs.existsSync(backupPath)) {
    fs.copyFileSync(dbFilePath, backupPath);
  }

  if (needsOrder) {
    runExec(`ALTER TABLE documents ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);
    // Giữ đúng thứ tự đang hiển thị ở bản cũ (mới thêm đứng trước)
    runExec(
      `UPDATE documents SET sort_order = (
         SELECT COUNT(*) FROM documents other
         WHERE other.subject_id = documents.subject_id
           AND (other.created_at > documents.created_at
             OR (other.created_at = documents.created_at AND other.rowid < documents.rowid))
       )`
    );
  }
  if (needsNoteDoc) {
    runExec(
      `ALTER TABLE notes ADD COLUMN document_id TEXT REFERENCES documents(id) ON DELETE SET NULL`
    );
  }
  if (needsChatDoc) {
    runExec(
      `ALTER TABLE chat_messages ADD COLUMN document_id TEXT REFERENCES documents(id) ON DELETE CASCADE`
    );
  }
  writeDatabaseFile();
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
  migrateSchema();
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
       document_id AS documentId,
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
  content?: string,
  documentId: string | null = null
): NoteRecord {
  assertDocumentInSubject(documentId, subjectId);
  const cleanTitle = (title ?? '').trim() || 'Ghi chú mới';
  const body = typeof content === 'string' ? content : `# ${cleanTitle}\n\n`;
  const id = crypto.randomUUID();
  const timestamp = nowIso();

  runExec(
    `INSERT INTO notes (id, subject_id, document_id, title, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, subjectId, documentId, cleanTitle, body, timestamp, timestamp]
  );
  persistDatabase();

  return {
    id,
    subjectId,
    documentId,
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
       document_id AS documentId,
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
  const nextDocumentId =
    payload.documentId !== undefined ? payload.documentId : existing.documentId;
  assertDocumentInSubject(nextDocumentId, existing.subjectId);
  const timestamp = nowIso();

  runExec(
    `UPDATE notes
     SET title = ?, content = ?, document_id = ?, updated_at = ?
     WHERE id = ?`,
    [nextTitle, nextContent, nextDocumentId, timestamp, id]
  );
  persistDatabase();

  return {
    ...existing,
    documentId: nextDocumentId,
    title: nextTitle,
    content: nextContent,
    updatedAt: timestamp,
  };
}

export function deleteNote(id: string): void {
  runExec(`DELETE FROM notes WHERE id = ?`, [id]);
  persistDatabase();
}

/** Chặn gắn nhầm ghi chú / câu hỏi vào tài liệu của môn khác. */
function assertDocumentInSubject(documentId: string | null, subjectId: string): void {
  if (documentId === null) return;
  const rows = queryAll<{ id: string }>(
    `SELECT id FROM documents WHERE id = ? AND subject_id = ?`,
    [documentId, subjectId]
  );
  if (rows.length === 0) {
    throw new Error('Tài liệu này không còn trong môn học.');
  }
}

/** Lưu thứ tự tài liệu sau khi người dùng kéo-thả (giống đổi chỗ các sheet Excel). */
export function reorderDocuments(subjectId: string, orderedIds: string[]): void {
  orderedIds.forEach((docId, index) => {
    runExec(`UPDATE documents SET sort_order = ? WHERE id = ? AND subject_id = ?`, [
      index,
      docId,
      subjectId,
    ]);
  });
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
     ORDER BY d.sort_order ASC, d.created_at DESC`,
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
    // Tài liệu mới đứng cuối, không chen vào thứ tự người dùng đã sắp
    `INSERT INTO documents (id, subject_id, name, ext, file_path, page_count, created_at, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?,
       (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM documents WHERE subject_id = ?))`,
    [
      imported.id,
      subjectId,
      imported.name,
      imported.ext,
      imported.filePath,
      imported.pageCount,
      timestamp,
      subjectId,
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
    removeStoredFile(existing);
  }
}

const ANNOTATION_KINDS = new Set<string>(['highlight', 'underline', 'marker', 'pen', 'note']);
const MAX_ANNOTATION_JSON = 200_000;

export function listAnnotations(documentId: string): AnnotationRecord[] {
  return queryAll<Omit<AnnotationRecord, 'data'> & { dataJson: string }>(
    `SELECT id, document_id AS documentId, page_number AS page, kind, color, data_json AS dataJson
     FROM annotations
     WHERE document_id = ?
     ORDER BY created_at ASC, rowid ASC`,
    [documentId]
  ).flatMap(({ dataJson, ...row }) => {
    try {
      return [{ ...row, data: JSON.parse(dataJson) as AnnotationData }];
    } catch {
      return []; // 1 đánh dấu hỏng không được làm mất các đánh dấu còn lại
    }
  });
}

/** Thêm mới, hoặc sửa (nội dung giấy nhớ, màu) nếu id đã có. */
export function saveAnnotation(item: AnnotationRecord): void {
  const dataJson = JSON.stringify(item.data ?? {});
  if (
    !item.id ||
    !ANNOTATION_KINDS.has(item.kind) ||
    !Number.isInteger(item.page) ||
    item.page < 1 ||
    dataJson.length > MAX_ANNOTATION_JSON
  ) {
    throw new Error('Đánh dấu này không hợp lệ nên chưa lưu được.');
  }
  if (!getDocumentForRead(item.documentId)) {
    throw new Error('Tài liệu này không còn trong môn học.');
  }
  runExec(
    `INSERT INTO annotations (id, document_id, page_number, kind, color, data_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET color = excluded.color, data_json = excluded.data_json`,
    [item.id, item.documentId, item.page, item.kind, String(item.color), dataJson, nowIso()]
  );
  persistDatabase();
}

export function deleteAnnotation(id: string): void {
  runExec(`DELETE FROM annotations WHERE id = ?`, [id]);
  persistDatabase();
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

/** documentId = null → lấy đoạn chữ của mọi tài liệu trong môn. */
export function listChunksBySubject(
  subjectId: string,
  documentId: string | null = null
): SearchableChunk[] {
  return queryAll<SearchableChunk>(
    `SELECT
       d.name AS documentName,
       c.page_number AS pageNumber,
       c.content AS content
     FROM document_chunks c
     INNER JOIN documents d ON d.id = c.document_id
     WHERE c.subject_id = ? AND (? IS NULL OR c.document_id = ?)
     ORDER BY d.sort_order ASC, d.created_at DESC, c.page_number ASC`,
    [subjectId, documentId, documentId]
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
  const meta = readMeta();
  const providers = Object.fromEntries(
    AI_PROVIDER_IDS.map((id) => {
      const { apiKey, keySource } = readApiKey(id, meta);
      return [
        id,
        {
          hasApiKey: Boolean(apiKey),
          maskedApiKey: maskApiKey(apiKey),
          keySource,
          model: readModel(id, meta),
        },
      ];
    })
  ) as AppSettingsRecord['providers'];
  return {
    aiProvider: readProviderId(meta),
    providers,
    theme: meta.get('theme') === 'dark' ? 'dark' : 'light',
  };
}

/** Chỉ dùng trong tiến trình chính (gọi AI) — khóa gốc không bao giờ gửi sang giao diện. */
export function getAiConfigWithKey(providerId?: AiProviderId): {
  provider: AiProviderId;
  apiKey: string;
  model: string;
} {
  const meta = readMeta();
  const provider = providerId ?? readProviderId(meta);
  return { provider, apiKey: readApiKey(provider, meta).apiKey, model: readModel(provider, meta) };
}

function readMeta(): Map<string, string> {
  return new Map(
    queryAll<{ key: string; value: string }>(`SELECT key, value FROM app_meta`).map((r) => [
      r.key,
      r.value,
    ])
  );
}

function writeMeta(key: string, value: string): void {
  runExec(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`, [key, value]);
}

function readProviderId(meta: Map<string, string>): AiProviderId {
  const saved = meta.get('ai_provider');
  return isAiProviderId(saved) ? saved : 'gemini';
}

function readModel(provider: AiProviderId, meta: Map<string, string>): string {
  const model = meta.get(`${provider}_model`)?.trim() || 'auto';
  // Google đã ngừng Gemini 1.x / 2.x → chuyển sang tự chọn model mới
  return provider === 'gemini' && /^gemini-[12](\.|-)/.test(model) ? 'auto' : model;
}

/** Khóa mã hóa lưu ở "<hãng>_api_key_enc"; bản chưa mã hóa ở "<hãng>_api_key" (chỉ khi Windows không hỗ trợ). */
function readApiKey(
  provider: AiProviderId,
  meta: Map<string, string>
): { apiKey: string; keySource: KeySource } {
  const encrypted = meta.get(`${provider}_api_key_enc`);
  if (encrypted && safeStorage.isEncryptionAvailable()) {
    try {
      const apiKey = safeStorage.decryptString(Buffer.from(encrypted, 'base64')).trim();
      if (apiKey) return { apiKey, keySource: 'saved' };
    } catch {
      // Khóa mã hóa bởi tài khoản Windows khác → coi như chưa có
    }
  }

  const plain = (meta.get(`${provider}_api_key`) ?? '').trim();
  if (plain) {
    // Tự động nâng cấp sang lưu mã hóa theo tài khoản Windows
    if (safeStorage.isEncryptionAvailable()) {
      storeApiKey(provider, plain);
      persistDatabase();
    }
    return { apiKey: plain, keySource: 'saved' };
  }

  const envKey = provider === 'gemini' ? readEnvLocalApiKey() : '';
  return envKey ? { apiKey: envKey, keySource: 'env' } : { apiKey: '', keySource: 'none' };
}

function storeApiKey(provider: AiProviderId, apiKey: string): void {
  if (safeStorage.isEncryptionAvailable()) {
    writeMeta(
      `${provider}_api_key_enc`,
      safeStorage.encryptString(apiKey).toString('base64')
    );
    runExec(`DELETE FROM app_meta WHERE key = ?`, [`${provider}_api_key`]);
  } else {
    writeMeta(`${provider}_api_key`, apiKey);
  }
}

export function saveSettings(settings: SaveSettingsPayload): AppSettingsRecord {
  if (settings.aiProvider !== undefined && !isAiProviderId(settings.aiProvider)) {
    throw new Error('Hãng AI này chưa được hỗ trợ.');
  }
  const provider = settings.aiProvider ?? readProviderId(readMeta());
  const cleanKey = (settings.apiKey ?? '').trim();

  if (settings.clearApiKey) {
    runExec(`DELETE FROM app_meta WHERE key IN (?, ?)`, [
      `${provider}_api_key`,
      `${provider}_api_key_enc`,
    ]);
  } else if (cleanKey) {
    storeApiKey(provider, cleanKey);
  }
  if (settings.aiProvider !== undefined) writeMeta('ai_provider', provider);
  if (settings.model !== undefined) {
    writeMeta(`${provider}_model`, settings.model.trim() || 'auto');
  }
  if (settings.theme === 'light' || settings.theme === 'dark') {
    writeMeta('theme', settings.theme);
  }

  persistDatabase();
  return getSettings();
}

export function listChatMessages(subjectId: string): ChatMessageRecord[] {
  const rows = queryAll<{
    id: string;
    subjectId: string;
    documentId: string | null;
    question: string;
    answerJson: string;
    createdAt: string;
  }>(
    `SELECT
       id,
       subject_id AS subjectId,
       document_id AS documentId,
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
      documentId: row.documentId,
      question: row.question,
      answer: {
        foundInDocuments: Boolean(answer.foundInDocuments),
        fromDocuments: answer.fromDocuments ?? '',
        citations: Array.isArray(answer.citations) ? answer.citations : [],
        aiExplanation: answer.aiExplanation ?? '',
        modelLabel: answer.modelLabel,
      },
      createdAt: row.createdAt,
    };
  });
}

export function insertChatMessage(
  subjectId: string,
  question: string,
  answer: AiAnswerResult,
  documentId: string | null = null
): ChatMessageRecord {
  // Tài liệu có thể vừa bị xóa trong lúc chờ AI trả lời
  assertDocumentInSubject(documentId, subjectId);
  const id = crypto.randomUUID();
  const timestamp = nowIso();
  runExec(
    `INSERT INTO chat_messages (id, subject_id, document_id, question, answer_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, subjectId, documentId, question, JSON.stringify(answer), timestamp]
  );
  persistDatabase();

  return {
    id,
    subjectId,
    documentId,
    question,
    answer,
    createdAt: timestamp,
  };
}

/** Chỉ xóa đúng phiên đang mở: của 1 tài liệu, hoặc phiên chung của cả môn (null). */
export function clearChatMessages(subjectId: string, documentId: string | null): void {
  runExec(`DELETE FROM chat_messages WHERE subject_id = ? AND document_id IS ?`, [
    subjectId,
    documentId,
  ]);
  persistDatabase();
}
