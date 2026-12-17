import { useCallback, useEffect, useRef, useState } from 'react';
import { Coffee, X } from 'lucide-react';
import { formatAnswerAsMarkdown } from './utils/formatAnswer';
import { ConfirmDialog, ConfirmOptions } from './components/ConfirmDialog';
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
  Subject,
  ThemeMode,
  UpdateNoteInput,
} from './types/studyflow';

const THEME_STORAGE_KEY = 'studyflow.theme';
const LAST_SUBJECT_STORAGE_KEY = 'studyflow.lastSubjectId';

type ToastTone = 'info' | 'success' | 'error';

/** Bỏ phần tiền tố kỹ thuật mà Electron gắn vào thông báo lỗi. */
function cleanErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : '';
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  return cleaned || fallback;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().normalize('NFC');
}

export function App() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string | null>(null);

  const [notes, setNotes] = useState<Note[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [isImportingDocs, setIsImportingDocs] = useState(false);
  const [jumpRequest, setJumpRequest] = useState<DocJumpRequest | null>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [askingSubjectId, setAskingSubjectId] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettings>(() => ({
    hasApiKey: false,
    maskedApiKey: '',
    keySource: 'none',
    geminiModel: 'auto',
    theme: readStorage(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light',
  }));
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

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
  const isAskingAi = askingSubjectId !== null && askingSubjectId === activeSubjectId;

  const notify = useCallback((text: string, tone: ToastTone = 'info') => {
    setToast({ text, tone, id: Date.now() });
  }, []);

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

  // Phím tắt chung: Ctrl + , mở Cài đặt
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === ',') {
        e.preventDefault();
        setIsSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const loadSubjectWorkspace = useCallback(async (subjectId: string) => {
    if (!window.studyflow) return;
    const requestId = ++workspaceRequestRef.current;
    const [loadedNotes, loadedDocs, loadedChat] = await Promise.all([
      window.studyflow.notes.listBySubject(subjectId),
      window.studyflow.documents.listBySubject(subjectId),
      window.studyflow.ai.listChat(subjectId),
    ]);
    // Người dùng đã bấm sang môn khác trong lúc đang tải → bỏ kết quả cũ
    if (requestId !== workspaceRequestRef.current) return;

    setNotes(loadedNotes);
    setActiveNoteId((prevId) =>
      prevId && loadedNotes.some((n) => n.id === prevId) ? prevId : loadedNotes[0]?.id ?? null
    );

    setDocuments(loadedDocs);
    setActiveDocId((prevId) =>
      prevId && loadedDocs.some((d) => d.id === prevId) ? prevId : loadedDocs[0]?.id ?? null
    );

    setChatMessages(loadedChat);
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
        setActiveSubjectId(startId);
        if (startId) {
          await loadSubjectWorkspace(startId);
        }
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
  }, [loadSubjectWorkspace, notify]);

  useEffect(() => {
    if (activeSubjectId) writeStorage(LAST_SUBJECT_STORAGE_KEY, activeSubjectId);
  }, [activeSubjectId]);

  const handleSelectSubject = async (subjectId: string) => {
    if (subjectId === activeSubjectId) return;
    setActiveSubjectId(subjectId);
    setActiveNoteId(null);
    setActiveDocId(null);
    setJumpRequest(null);
    try {
      await loadSubjectWorkspace(subjectId);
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
    setActiveSubjectId(created.id);
    setActiveNoteId(null);
    setActiveDocId(null);
    await loadSubjectWorkspace(created.id);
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

    if (activeSubjectId === subject.id) {
      const nextId = remaining[0]?.id ?? null;
      setActiveSubjectId(nextId);
      setActiveNoteId(null);
      setActiveDocId(null);
      if (nextId) {
        await loadSubjectWorkspace(nextId);
      } else {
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
    // Đặt tên không trùng với ghi chú đã có
    const usedTitles = new Set(notes.map((n) => n.title));
    let index = notes.length + 1;
    while (usedTitles.has(`Ghi chú ${index}`)) index += 1;
    try {
      const created = await window.studyflow.notes.create(activeSubjectId, `Ghi chú ${index}`);
      setNotes((prev) => [...prev, created]);
      setActiveNoteId(created.id);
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
    const remaining = notes.filter((n) => n.id !== note.id);
    setNotes(remaining);
    if (activeNoteId === note.id || !remaining.some((n) => n.id === activeNoteId)) {
      setActiveNoteId(remaining[0]?.id ?? null);
    }
  };

  /** Hiển thị kết quả nhập file: thành công bao nhiêu, file nào lỗi và vì sao. */
  const applyImportResult = (subjectId: string, result: ImportDocumentsResult) => {
    if (activeSubjectIdRef.current === subjectId && result.imported.length > 0) {
      setDocuments((prev) => [...result.imported, ...prev]);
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

  const handleDeleteDoc = async (doc: DocumentItem) => {
    if (!window.studyflow) return;
    const confirmed = await askConfirm({
      title: `Xóa tài liệu "${doc.name}"?`,
      message: 'File sẽ bị gỡ khỏi môn học này (file gốc trên máy bạn vẫn còn nguyên).',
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
    const remaining = documents.filter((d) => d.id !== doc.id);
    setDocuments(remaining);
    if (activeDocId === doc.id || !remaining.some((d) => d.id === activeDocId)) {
      setActiveDocId(remaining[0]?.id ?? null);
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

  const handleSaveSettings = async (next: SaveSettingsInput) => {
    if (!window.studyflow) return;
    try {
      const saved = await window.studyflow.settings.save(next);
      setSettings(saved);
      if (next.clearApiKey) {
        notify('Đã xóa Gemini API Key khỏi máy.');
      } else if (next.geminiApiKey) {
        notify('Đã lưu an toàn Gemini API Key!', 'success');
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
    setAskingSubjectId(subjectId);
    try {
      const created = await window.studyflow.ai.ask(subjectId, question);
      if (activeSubjectIdRef.current === subjectId) {
        setChatMessages((prev) => [...prev, created]);
      } else {
        const subjectName = subjects.find((s) => s.id === subjectId)?.name ?? 'trước';
        notify(`AI đã trả lời câu hỏi của môn "${subjectName}" — mở lại môn đó để xem.`, 'success');
      }
    } finally {
      setAskingSubjectId((current) => (current === subjectId ? null : current));
    }
  };

  const handleClearChat = async () => {
    if (!window.studyflow || !activeSubjectId) return;
    const confirmed = await askConfirm({
      title: 'Xóa lịch sử hỏi đáp?',
      message: 'Toàn bộ câu hỏi và câu trả lời AI của môn học này sẽ bị xóa.',
      confirmLabel: 'Xóa lịch sử',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await window.studyflow.ai.clearChat(activeSubjectId);
      setChatMessages([]);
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
    if (doc.ext !== '.pdf') {
      notify(`Đã mở "${doc.name}".`);
    }
  };

  /** Chép câu trả lời AI vào cuối ghi chú đang mở (hoặc tạo ghi chú mới). */
  const handleSaveAnswerToNote = async (message: ChatMessage) => {
    if (!window.studyflow || !activeSubjectId) return;
    const block = formatAnswerAsMarkdown(message);
    const target = notes.find((n) => n.id === activeNoteId) ?? notes[0] ?? null;
    try {
      if (!target) {
        const created = await window.studyflow.notes.create(
          activeSubjectId,
          'Ghi chú từ AI',
          `# Ghi chú từ AI\n\n${block}\n`
        );
        setNotes((prev) => [...prev, created]);
        setActiveNoteId(created.id);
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
        hasApiKey={settings.hasApiKey}
        theme={settings.theme}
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
        <Sidebar
          subjects={subjects}
          activeSubjectId={activeSubjectId}
          onSelectSubject={(id) => void handleSelectSubject(id)}
          onOpenCreateSubject={handleOpenCreateSubject}
          onOpenEditSubject={handleOpenEditSubject}
          onDeleteSubject={(subject) => void handleDeleteSubject(subject)}
          onOpenDataFolder={() => void handleOpenDataFolder()}
        />

        <WorkspaceShell
          subject={activeSubject}
          notes={notes}
          activeNoteId={activeNoteId}
          documents={documents}
          activeDocId={activeDocId}
          isImportingDocs={isImportingDocs}
          jumpRequest={jumpRequest}
          chatMessages={chatMessages}
          isAskingAi={isAskingAi}
          hasApiKey={settings.hasApiKey}
          onSelectNote={setActiveNoteId}
          onCreateNote={handleCreateNote}
          onUpdateNote={handleUpdateNote}
          onDeleteNote={handleDeleteNote}
          onSelectDoc={setActiveDocId}
          onImportDocs={handleImportDocs}
          onImportPaths={handleImportPaths}
          onDeleteDoc={handleDeleteDoc}
          onReadDocContent={handleReadDocContent}
          onAskAi={handleAskAi}
          onClearChat={handleClearChat}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenCreateSubject={handleOpenCreateSubject}
          onOpenCitation={handleOpenCitation}
          onSaveAnswerToNote={handleSaveAnswerToNote}
          onNotify={notify}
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
