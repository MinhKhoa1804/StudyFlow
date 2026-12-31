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
  /** null = ghi chú chung của cả môn; có giá trị = ghi chú riêng của 1 tài liệu. */
  documentId: string | null;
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
  /** Hãng và model đã trả lời (câu trả lời cũ không có). */
  modelLabel?: string;
}

export interface ChatMessage {
  id: string;
  subjectId: string;
  /** null = phiên hỏi đáp chung của cả môn; có giá trị = phiên riêng của 1 tài liệu. */
  documentId: string | null;
  question: string;
  answer: AiAnswer;
  createdAt: string;
}

export type AnnotationKind = 'highlight' | 'underline' | 'marker' | 'pen' | 'note';

/** Đánh dấu trên tài liệu. Mọi tọa độ tính theo tỷ lệ của trang (0–1). */
export interface Annotation {
  id: string;
  documentId: string;
  page: number;
  kind: AnnotationKind;
  color: string;
  data: {
    /** Tô màu / gạch chân theo dòng chữ. */
    rects?: { x: number; y: number; w: number; h: number }[];
    /** Nét bút; với giấy nhớ là 1 điểm đặt giấy. */
    points?: [number, number][];
    /** Độ dày nét bút, tính theo bề ngang trang. */
    width?: number;
    text?: string;
  };
}

export type AiProviderId = 'gemini' | 'claude' | 'openai' | 'openrouter';

export interface AiModelInfo {
  id: string;
  label: string;
  group?: string;
}

export interface AiKeyCheck {
  ok: boolean;
  message: string;
  models: AiModelInfo[];
}

/** Cài đặt nhận từ Electron — chỉ có bản che của API Key, không có key gốc. */
export interface AppSettings {
  aiProvider: AiProviderId;
  providers: Record<
    AiProviderId,
    {
      hasApiKey: boolean;
      maskedApiKey: string;
      keySource: 'saved' | 'env' | 'none';
      model: string;
    }
  >;
  theme: ThemeMode;
}

/** Trường nào để trống (undefined) thì giữ nguyên giá trị cũ. */
export interface SaveSettingsInput {
  /** Hãng AI đang dùng; các trường khóa và model bên dưới là của hãng này. */
  aiProvider?: AiProviderId;
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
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
  /** Chuyển ghi chú sang tài liệu khác (null = ra phần chung của cả môn). */
  documentId?: string | null;
}

/** Ghi chú & hỏi AI đang xem ở phạm vi nào: riêng tài liệu đang mở, hay chung cả môn. */
export type StudyScope = 'document' | 'subject';
