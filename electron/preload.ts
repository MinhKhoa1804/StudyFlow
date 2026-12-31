import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AiProviderId } from './providers/types';
import type {
  AnnotationRecord,
  CreateSubjectPayload,
  SaveSettingsPayload,
  UpdateNotePayload,
  UpdateSubjectPayload,
} from './database';

contextBridge.exposeInMainWorld('studyflow', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  notifyBreak: (title: string, body: string) =>
    ipcRenderer.invoke('app:notify-break', title, body),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  /** Lấy đường dẫn thật của file được kéo-thả vào cửa sổ */
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  subjects: {
    list: () => ipcRenderer.invoke('subjects:list'),
    create: (input: CreateSubjectPayload) =>
      ipcRenderer.invoke('subjects:create', input),
    update: (id: string, input: UpdateSubjectPayload) =>
      ipcRenderer.invoke('subjects:update', id, input),
    delete: (id: string) => ipcRenderer.invoke('subjects:delete', id),
  },
  notes: {
    listBySubject: (subjectId: string) =>
      ipcRenderer.invoke('notes:list-by-subject', subjectId),
    create: (
      subjectId: string,
      title?: string,
      content?: string,
      documentId?: string | null
    ) => ipcRenderer.invoke('notes:create', subjectId, title, content, documentId ?? null),
    update: (id: string, input: UpdateNotePayload) =>
      ipcRenderer.invoke('notes:update', id, input),
    delete: (id: string) => ipcRenderer.invoke('notes:delete', id),
  },
  documents: {
    listBySubject: (subjectId: string) =>
      ipcRenderer.invoke('documents:list-by-subject', subjectId),
    pickAndImport: (subjectId: string) =>
      ipcRenderer.invoke('documents:pick-and-import', subjectId),
    importPaths: (subjectId: string, filePaths: string[]) =>
      ipcRenderer.invoke('documents:import-paths', subjectId, filePaths),
    readContent: (docId: string) =>
      ipcRenderer.invoke('documents:read-content', docId),
    reorder: (subjectId: string, orderedIds: string[]) =>
      ipcRenderer.invoke('documents:reorder', subjectId, orderedIds),
    delete: (docId: string) => ipcRenderer.invoke('documents:delete', docId),
  },
  annotations: {
    listByDocument: (docId: string) =>
      ipcRenderer.invoke('annotations:list-by-document', docId),
    save: (item: AnnotationRecord) => ipcRenderer.invoke('annotations:save', item),
    delete: (id: string) => ipcRenderer.invoke('annotations:delete', id),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings: SaveSettingsPayload) =>
      ipcRenderer.invoke('settings:save', settings),
    checkKey: (provider: AiProviderId, apiKey?: string) =>
      ipcRenderer.invoke('settings:check-key', provider, apiKey),
  },
  ai: {
    listChat: (subjectId: string) =>
      ipcRenderer.invoke('ai:list-chat', subjectId),
    /** documentId = null → hỏi trên mọi tài liệu của môn. */
    ask: (subjectId: string, question: string, documentId: string | null) =>
      ipcRenderer.invoke('ai:ask', subjectId, question, documentId),
    clearChat: (subjectId: string, documentId: string | null) =>
      ipcRenderer.invoke('ai:clear-chat', subjectId, documentId),
  },
});
