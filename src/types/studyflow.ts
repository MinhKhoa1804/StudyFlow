export type ThemeMode = 'light' | 'dark';

export interface Subject {
  id: string;
  name: string;
  color: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: string;
  subjectId: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  subjectId: string;
  name: string;
  ext: string;
  pageCount: number;
  hasText: boolean;
  createdAt: string;
}

export interface DocumentContent {
  id: string;
  name: string;
  ext: string;
  pageCount: number;
  pdfBytes?: Uint8Array;
  imageBytes?: Uint8Array;
  mimeType?: string;
  textContent?: string;
}

export interface AiCitation {
  fileName: string;
  page: number;
  quote?: string;
}

export interface AiAnswer {
  foundInDocuments: boolean;
  fromDocuments: string;
  citations: AiCitation[];
  aiExplanation: string;
}

export interface ChatMessage {
  id: string;
  subjectId: string;
  question: string;
  answer: AiAnswer;
  createdAt: string;
}

/** Cài đặt nhận từ Electron — chỉ có bản che của API Key, không có key gốc. */
export interface AppSettings {
  hasApiKey: boolean;
  maskedApiKey: string;
  keySource: 'saved' | 'env' | 'none';
  geminiModel: string;
  theme: ThemeMode;
}

/** Trường nào để trống (undefined) thì giữ nguyên giá trị cũ. */
export interface SaveSettingsInput {
  geminiApiKey?: string;
  clearApiKey?: boolean;
  geminiModel?: string;
  theme?: ThemeMode;
}

export interface ImportDocumentsResult {
  imported: DocumentItem[];
  failed: { name: string; reason: string }[];
}

/** Yêu cầu mở tài liệu tại một trang cụ thể (bấm vào trích dẫn của AI). */
export interface DocJumpRequest {
  docId: string;
  page: number;
  nonce: number;
}

export interface CreateSubjectInput {
  name: string;
  color: string;
  description: string;
}

export interface UpdateSubjectInput {
  name: string;
  color: string;
  description: string;
}

export interface UpdateNoteInput {
  title?: string;
  content?: string;
}
