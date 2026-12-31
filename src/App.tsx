import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Coffee, X } from 'lucide-react';
import { formatAnswerAsMarkdown } from './utils/formatAnswer';
import { ConfirmDialog, ConfirmOptions } from './components/ConfirmDialog';
import { ResizableSidebar } from './components/ResizableSidebar';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { SubjectModal } from './components/SubjectModal';
import { TopBar } from './components/TopBar';
import { WorkspaceShell } from './components/WorkspaceShell';
import type { TimerPhase } from './components/PomodoroTimer';
import {
  AiCitation,
  AppSettings,
  ChatMessage,
  DocJumpRequest,
  DocumentContent,
  DocumentItem,
  ImportDocumentsResult,
  Note,
  SaveSettingsInput,
  StudyScope,
  Subject,
  ThemeMode,
  UpdateNoteInput,
} from './types/studyflow';
import { AI_PROVIDER_INFO } from './utils/aiProviders';
import { isPagedDoc } from './utils/docTypes';
import { readStorage, useStoredFlag, writeStorage } from './utils/storage';

const THEME_STORAGE_KEY = 'studyflow.theme';
const LAST_SUBJECT_STORAGE_KEY = 'studyflow.lastSubjectId';
const SCOPE_STORAGE_KEY = 'studyflow.studyScope';
/** Tài liệu đang mở của từng môn → quay lại môn đó vẫn đúng tài liệu cũ. */
const OPEN_DOC_KEY_PREFIX = 'studyflow.openDoc.';
const SIDEBAR_OPEN_STORAGE_KEY = 'studyflow.sidebarOpen';
const PANEL_DOCKED_STORAGE_KEY = 'studyflow.studyPanelDocked';

type ToastTone = 'info' | 'success' | 'error';

/** Bỏ phần tiền tố kỹ thuật mà Electron gắn vào thông báo lỗi. */
function cleanErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : '';
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  return cleaned || fallback;
}

/** Mỗi tài liệu 1 phiên ghi chú / hỏi AI riêng; docId = null là phiên chung của cả môn. */
function makeSessionKey(subjectId: string | null, docId: string | null): string {
  return `${subjectId ?? ''}|${docId ?? 'subject'}`;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().normalize('NFC');
}

const EMPTY_PROVIDER = {
  hasApiKey: false,
  maskedApiKey: '',
  keySource: 'none',
  model: 'auto',
} as const;

export function App() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);

  const [notes, setNotes] = useState<Note[]>([]);
  /** Ghi chú đang mở của từng phiên (mã phiên → id ghi chú). */
  const [openNotes, setOpenNotes] = useState<Record<string, string>>({});
  const [scopeChoice, setScopeChoice] = useState<StudyScope>(() =>
    readStorage(SCOPE_STORAGE_KEY) === 'subject' ? 'subject' : 'document'
  );
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [isImportingDocs, setIsImportingDocs] = useState(false);
  const [jumpRequest, setJumpRequest] = useState<DocJumpRequest | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  /** Các phiên đang chờ AI trả lời (có thể hỏi ở nhiều tài liệu cùng lúc). */
  const [askingSessions, setAskingSessions] = useState<ReadonlySet<string>>(() => new Set());

  const [settings, setSettings] = useState<AppSettings>(() => ({
    aiProvider: 'gemini',
    providers: {
      gemini: EMPTY_PROVIDER,
      claude: EMPTY_PROVIDER,
      openai: EMPTY_PROVIDER,
      openrouter: EMPTY_PROVIDER,
    },
    theme: readStorage(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light',
  }));
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const aiProviderName = AI_PROVIDER_INFO[settings.aiProvider].name;
  const { hasApiKey } = settings.providers[settings.aiProvider];

  const [isSidebarOpen, setIsSidebarOpen] = useStoredFlag(SIDEBAR_OPEN_STORAGE_KEY, true);
  const [isPanelDocked, setIsPanelDocked] = useStoredFlag(PANEL_DOCKED_STORAGE_KEY, true);

  const [isLoading, setIsLoading] = useState(true);
  const [isSubjectModalOpen, setIsSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);

  const [toast, setToast] = useState<{ text: string; tone: ToastTone; id: number } | null>(null);
  const [breakReminder, setBreakReminder] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (ok: boolean) => void;
  } | null>(null);

  /** Môn đang mở (dùng trong các tác vụ chạy lâu để tránh cập nhật nhầm môn). */
  const activeSubjectIdRef = useRef<string | null>(null);
  activeSubjectIdRef.current = activeSubjectId;
  const workspaceRequestRef = useRef(0);

  const activeSubject = subjects.find((item) => item.id === activeSubjectId) ?? null;

  const activeDoc = documents.find((d) => d.id === activeDocId) ?? documents[0] ?? null;
  // Môn chưa có tài liệu → chỉ có phần chung của cả môn
  const scope: StudyScope = activeDoc ? scopeChoice : 'subject';
  const sessionDocId = scope === 'document' && activeDoc ? activeDoc.id : null;
  const sessionKey = makeSessionKey(activeSubjectId, sessionDocId);
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;

  const sessionNotes = useMemo(
    () => notes.filter((n) => n.documentId === sessionDocId),
    [notes, sessionDocId]
  );
  const sessionChats = useMemo(
    () => chatMessages.filter((m) => m.documentId === sessionDocId),
    [chatMessages, sessionDocId]
  );
  const openDocId = activeDoc?.id ?? null;
  const scopeCounts = useMemo(
    () => ({
      docNotes: notes.filter((n) => openDocId !== null && n.documentId === openDocId).length,
      subjectNotes: notes.filter((n) => n.documentId === null).length,
      docChats: chatMessages.filter((m) => openDocId !== null && m.documentId === openDocId).length,
      subjectChats: chatMessages.filter((m) => m.documentId === null).length,
    }),
    [notes, chatMessages, openDocId]
  );
  const activeNote =
    sessionNotes.find((n) => n.id === openNotes[sessionKey]) ?? sessionNotes[0] ?? null;
  const isAskingAi = askingSessions.has(sessionKey);

  const openNote = (noteId: string, key = sessionKey) =>
    setOpenNotes((prev) => ({ ...prev, [key]: noteId }));

  const handleChangeScope = useCallback((next: StudyScope) => {
    setScopeChoice(next);
    writeStorage(SCOPE_STORAGE_KEY, next);
  }, []);

  const notify = useCallback((text: string, tone: ToastTone = 'info') => {
    setToast({ text, tone, id: Date.now() });
  }, []);

  const handleError = useCallback((text: string) => notify(text, 'error'), [notify]);

  const askConfirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setConfirmState({ options, resolve })),
    []
  );

  const handleConfirmResult = useCallback(
    (ok: boolean) => {
      confirmState?.resolve(ok);
      setConfirmState(null);
    },
    [confirmState]
  );

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    writeStorage(THEME_STORAGE_KEY, settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => setToast(null),
      toast.tone === 'error' ? 7000 : 3500
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Phím tắt chung: Ctrl + , mở Cài đặt · Alt + 1 / Alt + 2 ẩn hiện 2 thanh bên
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === '1' || e.key === '2')) {
        e.preventDefault();
        if (e.key === '1') setIsSidebarOpen(!isSidebarOpen);
        else setIsPanelDocked(!isPanelDocked);
        return;
      }
      if (e.ctrlKey && e.key === ',') {
        e.preventDefault();
        setIsSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isSidebarOpen, isPanelDocked, setIsSidebarOpen, setIsPanelDocked]);

  /** Mở một môn: dọn dữ liệu môn cũ, tải môn mới rồi mở lại đúng tài liệu lần trước. */
  const openSubject = useCallback(async (subjectId: string) => {
    if (!window.studyflow) return;
    const requestId = ++workspaceRequestRef.current;
    setActiveSubjectId(subjectId);
    setIsLoadingWorkspace(true);
    setNotes([]);
    setDocuments([]);
    setChatMessages([]);
    setActiveDocId(null);
    setJumpRequest(null);
    try {
      const [loadedNotes, loadedDocs, loadedChat] = await Promise.all([
        window.studyflow.notes.listBySubject(subjectId),
        window.studyflow.documents.listBySubject(subjectId),
        window.studyflow.ai.listChat(subjectId),
      ]);
      // Người dùng đã bấm sang môn khác trong lúc đang tải → bỏ kết quả cũ
      if (requestId !== workspaceRequestRef.current) return;

      const lastDocId = readStorage(OPEN_DOC_KEY_PREFIX + subjectId);
      setNotes(loadedNotes);
      setDocuments(loadedDocs);
      setActiveDocId(
        (loadedDocs.find((d) => d.id === lastDocId) ?? loadedDocs[0])?.id ?? null
      );
      setChatMessages(loadedChat);
    } finally {
      if (requestId === workspaceRequestRef.current) setIsLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function bootstrap() {
      if (!window.studyflow) {
        setIsLoading(false);
        notify('Không tìm thấy cầu nối Electron. Hãy mở app bằng file Mo-StudyFlow.bat.', 'error');
        return;
      }

      try {
        const [loadedSubjects, loadedSettings] = await Promise.all([
          window.studyflow.subjects.list(),
          window.studyflow.settings.get(),
        ]);

        if (!isMounted) return;
        setSubjects(loadedSubjects);
        setSettings(loadedSettings);

        // Mở lại môn học bạn dùng lần trước
        const lastId = readStorage(LAST_SUBJECT_STORAGE_KEY);
        const startId =
          (lastId && loadedSubjects.some((s) => s.id === lastId) ? lastId : null) ??
          loadedSubjects[0]?.id ??
          null;
        if (startId) await openSubject(startId);
      } catch (err) {
        if (isMounted) {
          notify(cleanErrorMessage(err, 'Có lỗi khi tải dữ liệu đã lưu.'), 'error');
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    void bootstrap();
    return () => {
      isMounted = false;
    };
  }, [openSubject, notify]);

  useEffect(() => {
    if (activeSubjectId) writeStorage(LAST_SUBJECT_STORAGE_KEY, activeSubjectId);
  }, [activeSubjectId]);

  // Ghi nhớ tài liệu đang mở của môn này (activeDocId được xóa trước khi đổi môn nên không ghi nhầm)
  useEffect(() => {
    if (activeSubjectId && activeDocId) {
      writeStorage(OPEN_DOC_KEY_PREFIX + activeSubjectId, activeDocId);
    }
  }, [activeSubjectId, activeDocId]);

  const handleSelectSubject = async (subjectId: string) => {
    if (subjectId === activeSubjectId) return;
    try {
      await openSubject(subjectId);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không mở được môn học này.'), 'error');
    }
  };

  const handleOpenCreateSubject = useCallback(() => {
    setEditingSubject(null);
    setIsSubjectModalOpen(true);
  }, []);

  const handleOpenEditSubject = (subject: Subject) => {
    setEditingSubject(subject);
    setIsSubjectModalOpen(true);
  };

  const handleSubmitSubjectModal = async (values: {
    name: string;
    color: string;
    description: string;
  }) => {
    if (!window.studyflow) return;

    if (editingSubject) {
      const updated = await window.studyflow.subjects.update(editingSubject.id, values);
      if (updated) {
        setSubjects((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        notify(`Đã cập nhật môn "${updated.name}".`, 'success');
      }
      return;
    }

    const created = await window.studyflow.subjects.create(values);
    setSubjects((prev) => [...prev, created]);
    await openSubject(created.id);
    notify(`Đã tạo môn "${created.name}". Hãy thêm tài liệu để bắt đầu học!`, 'success');
  };

  const handleDeleteSubject = async (subject: Subject) => {
    if (!window.studyflow) return;
    const confirmed = await askConfirm({
      title: `Xóa môn "${subject.name}"?`,
      message:
        'Toàn bộ tài liệu, ghi chú và lịch sử hỏi đáp AI của môn này sẽ bị xóa vĩnh viễn, không khôi phục được.',
      confirmLabel: 'Xóa môn học',
      danger: true,
    });
    if (!confirmed) return;

    try {
      await window.studyflow.subjects.delete(subject.id);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không xóa được môn học.'), 'error');
      return;
    }
    const remaining = subjects.filter((item) => item.id !== subject.id);
    setSubjects(remaining);
    writeStorage(OPEN_DOC_KEY_PREFIX + subject.id, null);

    if (activeSubjectId === subject.id) {
      const nextId = remaining[0]?.id ?? null;
      if (nextId) {
        await openSubject(nextId);
      } else {
        setActiveSubjectId(null);
        setActiveDocId(null);
        writeStorage(LAST_SUBJECT_STORAGE_KEY, null);
        setNotes([]);
        setDocuments([]);
        setChatMessages([]);
      }
    }
    notify(`Đã xóa môn "${subject.name}".`);
  };

  const handleCreateNote = async () => {
    if (!window.studyflow || !activeSubjectId) return;
    const key = sessionKey;
    // Đặt tên không trùng với ghi chú đã có
    const usedTitles = new Set(sessionNotes.map((n) => n.title));
    let index = sessionNotes.length + 1;
    while (usedTitles.has(`Ghi chú ${index}`)) index += 1;
    try {
      const created = await window.studyflow.notes.create(
        activeSubjectId,
        `Ghi chú ${index}`,
        undefined,
        sessionDocId
      );
      setNotes((prev) => [...prev, created]);
      openNote(created.id, key);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không tạo được ghi chú mới.'), 'error');
    }
  };

  const handleUpdateNote = useCallback(async (noteId: string, input: UpdateNoteInput) => {
    if (!window.studyflow) return;
    const updated = await window.studyflow.notes.update(noteId, input);
    if (updated) {
      setNotes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    }
  }, []);

  const handleDeleteNote = async (note: Note) => {
    if (!window.studyflow) return;
    const confirmed = await askConfirm({
      title: `Xóa ghi chú "${note.title}"?`,
      message: 'Nội dung ghi chú này sẽ bị xóa vĩnh viễn.',
      confirmLabel: 'Xóa ghi chú',
      danger: true,
    });
    if (!confirmed) return;

    try {
      await window.studyflow.notes.delete(note.id);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không xóa được ghi chú.'), 'error');
      return;
    }
    setNotes((prev) => prev.filter((n) => n.id !== note.id));
  };

  /** Chuyển ghi chú: từ "Cả môn" vào tài liệu đang mở, hoặc ngược lại. */
  const handleMoveNote = async (note: Note) => {
    if (!activeDoc) return;
    const targetDocId = note.documentId === null ? activeDoc.id : null;
    try {
      await handleUpdateNote(note.id, { documentId: targetDocId });
      openNote(note.id, makeSessionKey(note.subjectId, targetDocId));
      notify(
        targetDocId === null
          ? `Đã chuyển "${note.title}" ra phần Cả môn.`
          : `Đã chuyển "${note.title}" vào tài liệu "${activeDoc.name}".`,
        'success'
      );
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không chuyển được ghi chú.'), 'error');
    }
  };

  /** Hiển thị kết quả nhập file: thành công bao nhiêu, file nào lỗi và vì sao. */
  const applyImportResult = (subjectId: string, result: ImportDocumentsResult) => {
    if (activeSubjectIdRef.current === subjectId && result.imported.length > 0) {
      setDocuments((prev) => [...prev, ...result.imported]);
      setActiveDocId(result.imported[0].id);
    }
    const okCount = result.imported.length;
    const failCount = result.failed.length;
    if (failCount === 0 && okCount > 0) {
      notify(`Đã thêm ${okCount} tài liệu vào môn học.`, 'success');
    } else if (failCount > 0) {
      const first = result.failed[0];
      const detail = `"${first.name}": ${first.reason}`;
      notify(
        okCount > 0
          ? `Đã thêm ${okCount} tài liệu. ${failCount} file không thêm được — ${detail}`
          : failCount === 1
            ? `Không thêm được ${detail}`
            : `Không thêm được ${failCount} file. Ví dụ ${detail}`,
        'error'
      );
    }
  };

  const handleImportDocs = async () => {
    if (!window.studyflow || !activeSubjectId) return;
    const subjectId = activeSubjectId;
    setIsImportingDocs(true);
    try {
      const result = await window.studyflow.documents.pickAndImport(subjectId);
      applyImportResult(subjectId, result);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không thể đọc file vừa chọn. Hãy thử file khác.'), 'error');
    } finally {
      setIsImportingDocs(false);
    }
  };

  const handleImportPaths = async (paths: string[]) => {
    if (!window.studyflow || !activeSubjectId || paths.length === 0) return;
    const subjectId = activeSubjectId;
    setIsImportingDocs(true);
    try {
      const result = await window.studyflow.documents.importPaths(subjectId, paths);
      applyImportResult(subjectId, result);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không thể đọc file vừa thả vào.'), 'error');
    } finally {
      setIsImportingDocs(false);
    }
  };

  /** Đổi thứ tự ngay trên màn hình rồi mới lưu; lưu lỗi thì trả về như cũ. */
  const handleReorderDocs = async (orderedIds: string[]) => {
    if (!window.studyflow || !activeSubjectId) return;
    const subjectId = activeSubjectId;
    const previous = documents;
    const rank = new Map(orderedIds.map((id, index) => [id, index]));
    setDocuments((prev) =>
      [...prev].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
    );
    try {
      await window.studyflow.documents.reorder(subjectId, orderedIds);
    } catch (err) {
      if (activeSubjectIdRef.current === subjectId) setDocuments(previous);
      notify(cleanErrorMessage(err, 'Không lưu được thứ tự tài liệu.'), 'error');
    }
  };

  const handleDeleteDoc = async (doc: DocumentItem) => {
    if (!window.studyflow) return;
    const noteCount = notes.filter((n) => n.documentId === doc.id).length;
    const chatCount = chatMessages.filter((m) => m.documentId === doc.id).length;
    const confirmed = await askConfirm({
      title: `Xóa tài liệu "${doc.name}"?`,
      message: [
        'File sẽ bị gỡ khỏi môn học này (file gốc trên máy bạn vẫn còn nguyên).',
        noteCount > 0 ? `${noteCount} ghi chú riêng của tài liệu sẽ được giữ lại ở phần Cả môn.` : '',
        chatCount > 0 ? `${chatCount} câu hỏi AI riêng của tài liệu sẽ bị xóa.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: 'Xóa tài liệu',
      danger: true,
    });
    if (!confirmed) return;

    try {
      await window.studyflow.documents.delete(doc.id);
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không xóa được tài liệu.'), 'error');
      return;
    }
    const index = documents.findIndex((d) => d.id === doc.id);
    const remaining = documents.filter((d) => d.id !== doc.id);
    setDocuments(remaining);
    setNotes((prev) => prev.map((n) => (n.documentId === doc.id ? { ...n, documentId: null } : n)));
    setChatMessages((prev) => prev.filter((m) => m.documentId !== doc.id));
    if (activeDocId === doc.id || !remaining.some((d) => d.id === activeDocId)) {
      setActiveDocId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
    }
    notify(`Đã xóa tài liệu "${doc.name}".`);
  };

  const handleReadDocContent = useCallback(
    async (docId: string): Promise<DocumentContent | null> => {
      if (!window.studyflow) return null;
      return window.studyflow.documents.readContent(docId);
    },
    []
  );

  const handleSaveSettings = async (changes: SaveSettingsInput[]) => {
    if (!window.studyflow) return;
    try {
      for (const change of changes) {
        setSettings(await window.studyflow.settings.save(change));
      }
      const cleared = changes.find((c) => c.clearApiKey)?.aiProvider;
      if (cleared) {
        notify(`Đã xóa API Key của ${AI_PROVIDER_INFO[cleared].name} khỏi máy.`);
      } else if (changes.some((c) => c.apiKey)) {
        notify('Đã lưu an toàn API Key!', 'success');
      } else {
        notify('Đã cập nhật cài đặt.', 'success');
      }
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không lưu được cài đặt.'), 'error');
      throw err;
    }
  };

  const handleToggleTheme = async () => {
    const nextTheme: ThemeMode = settings.theme === 'dark' ? 'light' : 'dark';
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    try {
      // Chỉ lưu giao diện, không đụng tới API Key
      await window.studyflow?.settings.save({ theme: nextTheme });
    } catch {
      // Giao diện vẫn được nhớ trong localStorage, bỏ qua lỗi
    }
  };

  const handlePomodoroComplete = useCallback(
    (finishedPhase: TimerPhase, durations: { focusMin: number; breakMin: number }) => {
      const title = finishedPhase === 'focus' ? 'Đến giờ giải lao rồi!' : 'Hết giờ giải lao!';
      const body =
        finishedPhase === 'focus'
          ? `Bạn đã học xong ${durations.focusMin} phút. Hãy đứng dậy vươn vai, uống nước và nghỉ ${durations.breakMin} phút nhé. Đồng hồ nghỉ đã tự chạy.`
          : `Đã hết ${durations.breakMin} phút nghỉ. Bấm nút Play trên đồng hồ khi bạn sẵn sàng học tiếp.`;

      setBreakReminder(`${title} ${body}`);
      void window.studyflow?.notifyBreak(title, body);
    },
    []
  );

  const handleAskAi = async (question: string) => {
    if (!window.studyflow || !activeSubjectId) return;
    const subjectId = activeSubjectId;
    const docId = sessionDocId;
    const key = sessionKey;
    const subjectName = activeSubject?.name ?? 'trước';
    const place = docId
      ? `tài liệu "${activeDoc?.name ?? ''}" (môn ${subjectName})`
      : `môn "${subjectName}"`;
    setAskingSessions((prev) => new Set(prev).add(key));
    try {
      const created = await window.studyflow.ai.ask(subjectId, question, docId);
      if (activeSubjectIdRef.current === subjectId) {
        setChatMessages((prev) =>
          prev.some((m) => m.id === created.id) ? prev : [...prev, created]
        );
      }
      if (sessionKeyRef.current !== key) {
        notify(`AI đã trả lời câu hỏi của ${place} — mở lại để xem.`, 'success');
      }
    } catch (err) {
      if (sessionKeyRef.current !== key) {
        notify(`AI chưa trả lời được câu hỏi của ${place}: ${cleanErrorMessage(err, 'có lỗi.')}`, 'error');
      }
      throw err;
    } finally {
      setAskingSessions((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleClearChat = async () => {
    if (!window.studyflow || !activeSubjectId) return;
    const confirmed = await askConfirm({
      title: 'Xóa lịch sử hỏi đáp?',
      message: sessionDocId
        ? `Các câu hỏi và câu trả lời AI riêng của tài liệu "${activeDoc?.name ?? ''}" sẽ bị xóa. Phiên của tài liệu khác không bị ảnh hưởng.`
        : 'Các câu hỏi và câu trả lời AI chung của cả môn sẽ bị xóa. Phiên riêng của từng tài liệu không bị ảnh hưởng.',
      confirmLabel: 'Xóa lịch sử',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await window.studyflow.ai.clearChat(activeSubjectId, sessionDocId);
      setChatMessages((prev) => prev.filter((m) => m.documentId !== sessionDocId));
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không xóa được lịch sử.'), 'error');
    }
  };

  /** Bấm vào trích dẫn "file • Trang X" → mở tài liệu đó ở đúng trang. */
  const handleOpenCitation = (citation: AiCitation) => {
    const target = normalizeName(citation.fileName);
    const doc =
      documents.find((d) => normalizeName(d.name) === target) ??
      documents.find(
        (d) => normalizeName(d.name).includes(target) || target.includes(normalizeName(d.name))
      );
    if (!doc) {
      notify(`Không tìm thấy file "${citation.fileName}" trong môn này (có thể đã bị xóa).`, 'error');
      return;
    }
    setActiveDocId(doc.id);
    setJumpRequest({ docId: doc.id, page: citation.page, nonce: Date.now() });
    if (!isPagedDoc(doc.ext)) {
      notify(`Đã mở "${doc.name}".`);
    }
  };

  /** Chép câu trả lời AI vào cuối ghi chú đang mở (hoặc tạo ghi chú mới). */
  const handleSaveAnswerToNote = async (message: ChatMessage) => {
    if (!window.studyflow || !activeSubjectId) return;
    const block = formatAnswerAsMarkdown(message);
    const key = sessionKey;
    const target = activeNote;
    try {
      if (!target) {
        const created = await window.studyflow.notes.create(
          activeSubjectId,
          'Ghi chú từ AI',
          `# Ghi chú từ AI\n\n${block}\n`,
          sessionDocId
        );
        setNotes((prev) => [...prev, created]);
        openNote(created.id, key);
        notify('Đã tạo ghi chú mới "Ghi chú từ AI".', 'success');
        return;
      }
      const base = target.content.trimEnd();
      const nextContent = `${base}${base ? '\n\n---\n\n' : ''}${block}\n`;
      await handleUpdateNote(target.id, { content: nextContent });
      notify(`Đã thêm câu trả lời vào cuối ghi chú "${target.title}".`, 'success');
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không thêm được vào ghi chú.'), 'error');
    }
  };

  const handleOpenDataFolder = async () => {
    try {
      await window.studyflow?.openDataFolder();
    } catch (err) {
      notify(cleanErrorMessage(err, 'Không mở được thư mục dữ liệu.'), 'error');
    }
  };

  if (isLoading) {
    return (
      <div className="loading-screen">
        <p>Đang mở không gian học tập StudyFlow...</p>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <TopBar
        activeSubject={activeSubject}
        aiProviderName={aiProviderName}
        hasApiKey={hasApiKey}
        theme={settings.theme}
        isSidebarOpen={isSidebarOpen}
        isStudyPanelDocked={isPanelDocked}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        onToggleStudyPanel={() => setIsPanelDocked(!isPanelDocked)}
        onToggleTheme={() => void handleToggleTheme()}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onPomodoroComplete={handlePomodoroComplete}
      />

      {breakReminder && (
        <div className="break-reminder-bar" role="alert">
          <div className="break-reminder-content">
            <Coffee size={16} />
            <span>{breakReminder}</span>
          </div>
          <button
            type="button"
            className="break-close-btn"
            onClick={() => setBreakReminder(null)}
            aria-label="Đóng nhắc nhở"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <div className="app-body">
        <ResizableSidebar isOpen={isSidebarOpen} onOpenChange={setIsSidebarOpen}>
          <Sidebar
            subjects={subjects}
            activeSubjectId={activeSubjectId}
            onSelectSubject={(id) => void handleSelectSubject(id)}
            onOpenCreateSubject={handleOpenCreateSubject}
            onOpenEditSubject={handleOpenEditSubject}
            onDeleteSubject={(subject) => void handleDeleteSubject(subject)}
            onOpenDataFolder={() => void handleOpenDataFolder()}
          />
        </ResizableSidebar>

        <WorkspaceShell
          subject={activeSubject}
          isLoadingWorkspace={isLoadingWorkspace}
          isStudyPanelDocked={isPanelDocked}
          onStudyPanelDockedChange={setIsPanelDocked}
          scope={scope}
          sessionKey={sessionKey}
          scopeCounts={scopeCounts}
          onChangeScope={handleChangeScope}
          notes={sessionNotes}
          activeNoteId={activeNote?.id ?? null}
          documents={documents}
          activeDocId={activeDocId}
          isImportingDocs={isImportingDocs}
          jumpRequest={jumpRequest}
          chatMessages={sessionChats}
          isAskingAi={isAskingAi}
          aiProviderName={aiProviderName}
          hasApiKey={hasApiKey}
          onSelectNote={(noteId) => openNote(noteId)}
          onCreateNote={handleCreateNote}
          onUpdateNote={handleUpdateNote}
          onDeleteNote={handleDeleteNote}
          onMoveNote={handleMoveNote}
          onSelectDoc={setActiveDocId}
          onImportDocs={handleImportDocs}
          onImportPaths={handleImportPaths}
          onDeleteDoc={handleDeleteDoc}
          onReorderDocs={(ids) => void handleReorderDocs(ids)}
          onReadDocContent={handleReadDocContent}
          onAskAi={handleAskAi}
          onClearChat={handleClearChat}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenCreateSubject={handleOpenCreateSubject}
          onOpenCitation={handleOpenCitation}
          onSaveAnswerToNote={handleSaveAnswerToNote}
          onNotify={notify}
          onError={handleError}
        />
      </div>

      <SubjectModal
        isOpen={isSubjectModalOpen}
        editingSubject={editingSubject}
        onClose={() => setIsSubjectModalOpen(false)}
        onSubmit={handleSubmitSubjectModal}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        settings={settings}
        onClose={() => setIsSettingsOpen(false)}
        onSave={handleSaveSettings}
      />

      <ConfirmDialog options={confirmState?.options ?? null} onResult={handleConfirmResult} />

      {toast && (
        <div
          key={toast.id}
          className={`toast-banner is-${toast.tone}`}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className="toast-close"
            onClick={() => setToast(null)}
            aria-label="Đóng thông báo"
          >
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
