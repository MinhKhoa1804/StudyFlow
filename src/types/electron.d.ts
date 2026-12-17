import type {
  AppSettings,
  ChatMessage,
  CreateSubjectInput,
  DocumentContent,
  DocumentItem,
  ImportDocumentsResult,
  Note,
  SaveSettingsInput,
  Subject,
  UpdateNoteInput,
  UpdateSubjectInput,
} from './studyflow';

export interface AppInfo {
  appName: string;
  version: string;
  platform: string;
  dbPath: string;
}

export interface StudyFlowBridge {
  getAppInfo: () => Promise<AppInfo>;
  notifyBreak: (title: string, body: string) => Promise<void>;
  openDataFolder: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  getPathForFile: (file: File) => string;
  subjects: {
    list: () => Promise<Subject[]>;
    create: (input: CreateSubjectInput) => Promise<Subject>;
    update: (id: string, input: UpdateSubjectInput) => Promise<Subject | null>;
    delete: (id: string) => Promise<void>;
  };
  notes: {
    listBySubject: (subjectId: string) => Promise<Note[]>;
    create: (subjectId: string, title?: string, content?: string) => Promise<Note>;
    update: (id: string, input: UpdateNoteInput) => Promise<Note | null>;
    delete: (id: string) => Promise<void>;
  };
  documents: {
    listBySubject: (subjectId: string) => Promise<DocumentItem[]>;
    pickAndImport: (subjectId: string) => Promise<ImportDocumentsResult>;
    importPaths: (subjectId: string, filePaths: string[]) => Promise<ImportDocumentsResult>;
    readContent: (docId: string) => Promise<DocumentContent | null>;
    delete: (docId: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    save: (settings: SaveSettingsInput) => Promise<AppSettings>;
    testKey: (apiKey?: string) => Promise<{ ok: boolean; message: string }>;
  };
  ai: {
    listChat: (subjectId: string) => Promise<ChatMessage[]>;
    ask: (subjectId: string, question: string) => Promise<ChatMessage>;
    clearChat: (subjectId: string) => Promise<void>;
  };
}

declare global {
  interface Window {
    studyflow?: StudyFlowBridge;
  }
}
