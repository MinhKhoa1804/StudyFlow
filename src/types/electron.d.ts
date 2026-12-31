import type {
  AiKeyCheck,
  AiProviderId,
  Annotation,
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
    create: (
      subjectId: string,
      title?: string,
      content?: string,
      documentId?: string | null
    ) => Promise<Note>;
    update: (id: string, input: UpdateNoteInput) => Promise<Note | null>;
    delete: (id: string) => Promise<void>;
  };
  documents: {
    listBySubject: (subjectId: string) => Promise<DocumentItem[]>;
    pickAndImport: (subjectId: string) => Promise<ImportDocumentsResult>;
    importPaths: (subjectId: string, filePaths: string[]) => Promise<ImportDocumentsResult>;
    readContent: (docId: string) => Promise<DocumentContent | null>;
    reorder: (subjectId: string, orderedIds: string[]) => Promise<void>;
    delete: (docId: string) => Promise<void>;
  };
  annotations: {
    listByDocument: (docId: string) => Promise<Annotation[]>;
    save: (item: Annotation) => Promise<void>;
    delete: (id: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    save: (settings: SaveSettingsInput) => Promise<AppSettings>;
    checkKey: (provider: AiProviderId, apiKey?: string) => Promise<AiKeyCheck>;
  };
  ai: {
    listChat: (subjectId: string) => Promise<ChatMessage[]>;
    ask: (
      subjectId: string,
      question: string,
      documentId: string | null
    ) => Promise<ChatMessage>;
    clearChat: (subjectId: string, documentId: string | null) => Promise<void>;
  };
}

declare global {
  interface Window {
    studyflow?: StudyFlowBridge;
  }
}
