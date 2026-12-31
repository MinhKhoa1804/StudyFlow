import {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bold,
  Check,
  Code,
  Eye,
  FileInput,
  Heading2,
  Italic,
  Library,
  List,
  ListChecks,
  NotebookPen,
  PenLine,
  Plus,
  Quote,
  Trash2,
} from 'lucide-react';
import { Note, StudyScope, UpdateNoteInput } from '../types/studyflow';

interface MarkdownNotesPanelProps {
  subjectId: string;
  scope: StudyScope;
  /** Công tắc "tài liệu này / cả môn" (không có khi môn chưa có tài liệu). */
  scopeSwitch: ReactNode;
  hasActiveDoc: boolean;
  subjectNoteCount: number;
  onShowSubjectNotes: () => void;
  onMoveNote: (note: Note) => Promise<void>;
  notes: Note[];
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => Promise<void>;
  onUpdateNote: (noteId: string, input: UpdateNoteInput) => Promise<void>;
  onDeleteNote: (note: Note) => Promise<void>;
}

type SaveStatus = 'saved' | 'saving' | 'dirty' | 'error';
type ViewMode = 'edit' | 'preview';

const VIEW_MODE_STORAGE_KEY = 'studyflow.noteViewMode';

type WrapAction = { kind: 'wrap'; before: string; after: string; placeholder: string };
type PrefixAction = { kind: 'prefix'; prefix: string };

const TOOLBAR: Array<{
  id: string;
  label: string;
  icon: typeof Bold;
  action: WrapAction | PrefixAction;
}> = [
  { id: 'h2', label: 'Tiêu đề mục', icon: Heading2, action: { kind: 'prefix', prefix: '## ' } },
  { id: 'bold', label: 'In đậm (Ctrl+B)', icon: Bold, action: { kind: 'wrap', before: '**', after: '**', placeholder: 'chữ đậm' } },
  { id: 'italic', label: 'In nghiêng (Ctrl+I)', icon: Italic, action: { kind: 'wrap', before: '*', after: '*', placeholder: 'chữ nghiêng' } },
  { id: 'list', label: 'Gạch đầu dòng', icon: List, action: { kind: 'prefix', prefix: '- ' } },
  { id: 'check', label: 'Danh sách việc cần làm', icon: ListChecks, action: { kind: 'prefix', prefix: '- [ ] ' } },
  { id: 'quote', label: 'Trích dẫn / ghi nhớ', icon: Quote, action: { kind: 'prefix', prefix: '> ' } },
  { id: 'code', label: 'Công thức / mã', icon: Code, action: { kind: 'wrap', before: '`', after: '`', placeholder: 'công thức' } },
];

function loadViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'preview' ? 'preview' : 'edit';
  } catch {
    return 'edit';
  }
}

export function MarkdownNotesPanel({
  subjectId,
  scope,
  scopeSwitch,
  hasActiveDoc,
  subjectNoteCount,
  onShowSubjectNotes,
  onMoveNote,
  notes,
  activeNoteId,
  onSelectNote,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
}: MarkdownNotesPanelProps) {
  const activeNote = notes.find((n) => n.id === activeNoteId) ?? notes[0] ?? null;

  const [title, setTitle] = useState(activeNote?.title ?? '');
  const [content, setContent] = useState(activeNote?.content ?? '');
  const [mode, setMode] = useState<ViewMode>(loadViewMode);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<{
    noteId: string;
    title: string;
    content: string;
  } | null>(null);

  const flushPendingSave = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    setSaveStatus('saving');
    try {
      await onUpdateNote(pending.noteId, {
        title: pending.title,
        content: pending.content,
      });
      setSaveStatus(pendingRef.current ? 'dirty' : 'saved');
    } catch {
      // Lưu lỗi → giữ lại và tự thử lại sau 2 giây
      pendingRef.current = pendingRef.current ?? pending;
      setSaveStatus('error');
      timerRef.current = window.setTimeout(() => {
        void retryRef.current?.();
      }, 2000);
    }
  }, [onUpdateNote]);
  const retryRef = useRef<(() => Promise<void>) | null>(null);
  retryRef.current = flushPendingSave;

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  }, [mode]);

  // Đồng bộ dữ liệu khi đổi môn hoặc đổi ghi chú
  useEffect(() => {
    void flushPendingSave();
    setTitle(activeNote?.title ?? '');
    setContent(activeNote?.content ?? '');
    setSaveStatus('saved');
  }, [activeNote?.id, subjectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lưu ngay trước khi đóng cửa sổ / rời khung ghi chú
  useEffect(() => {
    const handleBeforeUnload = () => {
      void flushPendingSave();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const scheduleAutoSave = (noteId: string, nextTitle: string, nextContent: string) => {
    pendingRef.current = { noteId, title: nextTitle, content: nextContent };
    setSaveStatus('dirty');

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }

    timerRef.current = window.setTimeout(() => {
      void flushPendingSave();
    }, 500);
  };

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    if (activeNote) {
      scheduleAutoSave(activeNote.id, nextTitle, content);
    }
  };

  const handleContentChange = (nextContent: string) => {
    setContent(nextContent);
    if (activeNote) {
      scheduleAutoSave(activeNote.id, title, nextContent);
    }
  };

  /** Thay đoạn văn bản và đặt lại vị trí con trỏ sau khi React vẽ lại. */
  const replaceRange = (start: number, end: number, insert: string, selStart: number, selEnd: number) => {
    const next = content.slice(0, start) + insert + content.slice(end);
    handleContentChange(next);
    window.requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(selStart, selEnd);
    });
  };

  const applyAction = (action: WrapAction | PrefixAction) => {
    const ta = textareaRef.current;
    if (!ta || !activeNote) return;
    const { selectionStart: s, selectionEnd: e } = ta;

    if (action.kind === 'wrap') {
      const selected = content.slice(s, e) || action.placeholder;
      const insert = `${action.before}${selected}${action.after}`;
      const innerStart = s + action.before.length;
      replaceRange(s, e, insert, innerStart, innerStart + selected.length);
      return;
    }

    // Thêm tiền tố vào đầu mỗi dòng đang chọn (bấm lần nữa để bỏ)
    const lineStart = content.lastIndexOf('\n', s - 1) + 1;
    const lineEndIdx = content.indexOf('\n', e);
    const lineEnd = lineEndIdx === -1 ? content.length : lineEndIdx;
    const lines = content.slice(lineStart, lineEnd).split('\n');
    const allHave = lines.every((l) => l.startsWith(action.prefix));
    const updated = lines
      .map((l) => (allHave ? l.slice(action.prefix.length) : action.prefix + l))
      .join('\n');
    replaceRange(lineStart, lineEnd, updated, lineStart, lineStart + updated.length);
  };

  const handleEditorKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'b' || key === 'i') {
        e.preventDefault();
        applyAction(TOOLBAR.find((t) => t.id === (key === 'b' ? 'bold' : 'italic'))!.action);
        return;
      }
      if (key === 's') {
        e.preventDefault();
        void flushPendingSave();
        return;
      }
    }

    // Tab → thụt lề 2 dấu cách thay vì nhảy ra khỏi ô soạn thảo
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const ta = e.currentTarget;
      const { selectionStart: s, selectionEnd: end } = ta;
      if (!e.shiftKey) {
        replaceRange(s, end, '  ', s + 2, s + 2);
      } else {
        const lineStart = content.lastIndexOf('\n', s - 1) + 1;
        const leading = content.slice(lineStart, lineStart + 2).match(/^ {1,2}/)?.[0] ?? '';
        if (leading) {
          replaceRange(lineStart, lineStart + leading.length, '', Math.max(lineStart, s - leading.length), Math.max(lineStart, end - leading.length));
        }
      }
      return;
    }

    // Enter trong danh sách → tự thêm gạch đầu dòng cho dòng mới
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) {
      const ta = e.currentTarget;
      const { selectionStart: s, selectionEnd: end } = ta;
      if (s !== end) return;
      const lineStart = content.lastIndexOf('\n', s - 1) + 1;
      const line = content.slice(lineStart, s);
      const match = line.match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. )/);
      if (!match) return;
      e.preventDefault();
      const isEmptyItem = line.trim() === match[2].trim();
      if (isEmptyItem) {
        // Dòng trống trong danh sách → thoát khỏi danh sách
        replaceRange(lineStart, s, '', lineStart, lineStart);
        return;
      }
      let bullet = match[2];
      if (match[3]) bullet = `${Number(match[3]) + 1}. `;
      if (/\[[xX]\]/.test(bullet)) bullet = bullet.replace(/\[[xX]\]/, '[ ]');
      const insert = `\n${match[1]}${bullet}`;
      replaceRange(s, s, insert, s + insert.length, s + insert.length);
    }
  };

  const handleSwitchNote = async (noteId: string) => {
    await flushPendingSave();
    onSelectNote(noteId);
  };

  const handleCreate = async () => {
    await flushPendingSave();
    await onCreateNote();
    setMode('edit');
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <>
      <div className="panel-header is-wrapping">
        {scopeSwitch ?? (
          <div className="panel-title">
            <NotebookPen size={16} />
            <span>Ghi chú</span>
          </div>
        )}

        {activeNote && (
          <div className="note-header-controls">
            <span className={`save-pill is-${saveStatus}`} title="Ghi chú tự lưu sau khi bạn ngừng gõ nửa giây">
              <Check size={12} />
              {saveStatus === 'saving'
                ? 'Đang lưu...'
                : saveStatus === 'dirty'
                  ? 'Chờ lưu...'
                  : saveStatus === 'error'
                    ? 'Lưu lỗi, đang thử lại'
                    : 'Đã lưu'}
            </span>

            <div className="segmented-toggle" role="tablist" aria-label="Chế độ xem ghi chú">
              <button
                type="button"
                className={`seg-btn ${mode === 'edit' ? 'is-active' : ''}`}
                onClick={() => setMode('edit')}
              >
                <PenLine size={13} />
                <span>Viết</span>
              </button>
              <button
                type="button"
                className={`seg-btn ${mode === 'preview' ? 'is-active' : ''}`}
                onClick={() => {
                  void flushPendingSave();
                  setMode('preview');
                }}
              >
                <Eye size={13} />
                <span>Xem đẹp</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {activeNote && (
        <div className="notes-tabbar">
          <div className="notes-tabs-scroll">
            {notes.map((note) => (
              <button
                key={note.id}
                type="button"
                className={`note-tab ${activeNote?.id === note.id ? 'is-active' : ''}`}
                onClick={() => void handleSwitchNote(note.id)}
                title={note.title}
              >
                {note.id === activeNote?.id ? title || note.title : note.title}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="add-note-btn"
            onClick={() => void handleCreate()}
            title={
              scope === 'document'
                ? 'Tạo ghi chú mới riêng cho tài liệu đang mở'
                : 'Tạo ghi chú mới chung cho cả môn'
            }
          >
            <Plus size={14} />
            <span>Ghi chú mới</span>
          </button>
        </div>
      )}

      {!activeNote ? (
        <div className="panel-body empty-state">
          <p>
            {scope === 'document'
              ? 'Tài liệu này chưa có ghi chú riêng.'
              : 'Môn học này chưa có ghi chú chung nào.'}
          </p>
          <button
            type="button"
            className="primary-btn"
            onClick={() => void handleCreate()}
          >
            + Tạo ghi chú đầu tiên
          </button>
          {scope === 'document' && subjectNoteCount > 0 && (
            <button type="button" className="mini-text-btn" onClick={onShowSubjectNotes}>
              <Library size={13} />
              <span>Xem {subjectNoteCount} ghi chú chung của cả môn</span>
            </button>
          )}
        </div>
      ) : (
        <div className="note-editor-shell">
          <div className="note-title-bar">
            <input
              type="text"
              className="note-title-input"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Tiêu đề ghi chú..."
              maxLength={100}
            />
            {hasActiveDoc && (
              <button
                type="button"
                className="row-icon-btn"
                title={
                  scope === 'document'
                    ? 'Chuyển ghi chú này ra phần chung của cả môn'
                    : 'Chuyển ghi chú này vào tài liệu đang mở'
                }
                aria-label={
                  scope === 'document' ? 'Chuyển ra cả môn' : 'Chuyển vào tài liệu đang mở'
                }
                onClick={() => void flushPendingSave().then(() => onMoveNote(activeNote))}
              >
                {scope === 'document' ? <Library size={14} /> : <FileInput size={14} />}
              </button>
            )}
            <button
              type="button"
              className="row-icon-btn is-danger"
              title="Xóa ghi chú này"
              aria-label="Xóa ghi chú này"
              onClick={() => void onDeleteNote(activeNote)}
            >
              <Trash2 size={14} />
            </button>
          </div>

          {mode === 'edit' ? (
            <>
              <div className="md-toolbar" role="toolbar" aria-label="Định dạng ghi chú">
                {TOOLBAR.map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      className="md-tool-btn"
                      title={tool.label}
                      aria-label={tool.label}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyAction(tool.action)}
                    >
                      <Icon size={14} />
                    </button>
                  );
                })}
                <span className="md-toolbar-hint">{wordCount} từ</span>
              </div>
              <textarea
                ref={textareaRef}
                className="markdown-textarea"
                value={content}
                onChange={(e) => handleContentChange(e.target.value)}
                onKeyDown={handleEditorKeyDown}
                onBlur={() => void flushPendingSave()}
                spellCheck={false}
                placeholder="Gõ ghi chú tại đây... Dùng thanh công cụ phía trên để in đậm, gạch đầu dòng, tạo danh sách việc cần làm."
              />
            </>
          ) : (
            <div className="markdown-preview-body">
              {content.trim() ? (
                <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown>
              ) : (
                <p className="preview-empty">
                  Ghi chú đang trống. Chuyển sang tab <strong>Viết</strong> để nhập nội
                  dung.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
