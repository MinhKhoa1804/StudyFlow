import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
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
    create: (subjectId: string, title?: string, content?: string) =>
      ipcRenderer.invoke('notes:create', subjectId, title, content),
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
    delete: (docId: string) => ipcRenderer.invoke('documents:delete', docId),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings: SaveSettingsPayload) =>
      ipcRenderer.invoke('settings:save', settings),
    testKey: (apiKey?: string) => ipcRenderer.invoke('settings:test-key', apiKey),
  },
  ai: {
    listChat: (subjectId: string) =>
      ipcRenderer.invoke('ai:list-chat', subjectId),
    ask: (subjectId: string, question: string) =>
      ipcRenderer.invoke('ai:ask', subjectId, question),
    clearChat: (subjectId: string) =>
      ipcRenderer.invoke('ai:clear-chat', subjectId),
  },
});
