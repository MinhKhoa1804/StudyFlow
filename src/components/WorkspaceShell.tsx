import { useEffect, useRef, useState } from 'react';
import { GripVertical, NotebookPen, Sparkles } from 'lucide-react';
import {
  AiCitation,
  ChatMessage,
  DocJumpRequest,
  DocumentContent,
  DocumentItem,
  Note,
  Subject,
  UpdateNoteInput,
} from '../types/studyflow';
import { AiAssistantPanel } from './AiAssistantPanel';
import { DocumentsPanel } from './DocumentsPanel';
import { MarkdownNotesPanel } from './MarkdownNotesPanel';

const SPLIT_STORAGE_KEY = 'studyflow.splitRatio';
const RIGHT_TAB_STORAGE_KEY = 'studyflow.rightTab';
const MIN_SPLIT = 28;
const MAX_SPLIT = 72;

type RightTab = 'notes' | 'ai';

interface WorkspaceShellProps {
  subject: Subject | null;
  notes: Note[];
  activeNoteId: string | null;
  documents: DocumentItem[];
  activeDocId: string | null;
  isImportingDocs: boolean;
  jumpRequest: DocJumpRequest | null;
  chatMessages: ChatMessage[];
  isAskingAi: boolean;
  hasApiKey: boolean;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => Promise<void>;
  onUpdateNote: (noteId: string, input: UpdateNoteInput) => Promise<void>;
  onDeleteNote: (note: Note) => Promise<void>;
  onSelectDoc: (docId: string) => void;
  onImportDocs: () => Promise<void>;
  onImportPaths: (paths: string[]) => Promise<void>;
  onDeleteDoc: (doc: DocumentItem) => Promise<void>;
  onReadDocContent: (docId: string) => Promise<DocumentContent | null>;
  onAskAi: (question: string) => Promise<void>;
  onClearChat: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenCreateSubject: () => void;
  onOpenCitation: (citation: AiCitation) => void;
  onSaveAnswerToNote: (message: ChatMessage) => Promise<void>;
  onNotify: (text: string) => void;
}

function loadRightTab(): RightTab {
  try {
    return window.localStorage.getItem(RIGHT_TAB_STORAGE_KEY) === 'ai' ? 'ai' : 'notes';
  } catch {
    return 'notes';
  }
}

export function WorkspaceShell({
  subject,
  notes,
  activeNoteId,
  documents,
  activeDocId,
  isImportingDocs,
  jumpRequest,
  chatMessages,
  isAskingAi,
  hasApiKey,
  onSelectNote,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onSelectDoc,
  onImportDocs,
  onImportPaths,
  onDeleteDoc,
  onReadDocContent,
  onAskAi,
  onClearChat,
  onOpenSettings,
  onOpenCreateSubject,
  onOpenCitation,
  onSaveAnswerToNote,
  onNotify,
}: WorkspaceShellProps) {
  const [rightTab, setRightTab] = useState<RightTab>(loadRightTab);
  const [leftWidthPercent, setLeftWidthPercent] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(SPLIT_STORAGE_KEY));
      if (saved >= MIN_SPLIT && saved <= MAX_SPLIT) return saved;
    } catch {
      // ignore storage errors
    }
    return 50;
  });
  const [isResizing, setIsResizing] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, String(leftWidthPercent));
    } catch {
      // ignore storage errors
    }
  }, [leftWidthPercent]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RIGHT_TAB_STORAGE_KEY, rightTab);
    } catch {
      // ignore storage errors
    }
  }, [rightTab]);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;

      const rawPercent = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, Number(rawPercent.toFixed(1))));
      setLeftWidthPercent(clamped);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  if (!subject) {
    return (
      <main className="workspace workspace-empty">
        <div className="empty-state">
          <h2>Chào mừng bạn đến với StudyFlow!</h2>
          <p>
            Hãy tạo môn học đầu tiên để bắt đầu lưu tài liệu, ghi chú và hỏi đáp AI
            cho riêng bạn.
          </p>
          <button type="button" className="primary-btn" onClick={onOpenCreateSubject}>
            + Tạo môn học đầu tiên
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className={`workspace ${isResizing ? 'is-resizing' : ''}`}>
      <div className="workspace-header">
        <div className="workspace-heading">
          <h1 className="workspace-title">{subject.name}</h1>
          <p className="workspace-subtitle">
            {subject.description || 'Không gian học tập riêng cho môn học này'}
          </p>
        </div>

        <div className="workspace-mode-switcher" role="tablist" aria-label="Khung bên phải">
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'notes'}
            className={`mode-pill-btn ${rightTab === 'notes' ? 'is-active' : ''}`}
            onClick={() => setRightTab('notes')}
            title="Ghi chú (Ctrl + 1)"
          >
            <NotebookPen size={15} />
            <span>Ghi chú</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'ai'}
            className={`mode-pill-btn ${rightTab === 'ai' ? 'is-active' : ''}`}
            onClick={() => setRightTab('ai')}
            title="Trợ lý AI (Ctrl + 2)"
          >
            <Sparkles size={15} />
            <span>Trợ lý AI</span>
            {chatMessages.length > 0 && (
              <span className="tab-count-badge">{chatMessages.length}</span>
            )}
          </button>
        </div>
      </div>

      <WorkspaceTabShortcuts onSwitch={setRightTab} />

      <div ref={splitContainerRef} className="split-flex">
        <div className="split-pane" style={{ width: `${leftWidthPercent}%` }}>
          <DocumentsPanel
            documents={documents}
            activeDocId={activeDocId}
            isImporting={isImportingDocs}
            jumpRequest={jumpRequest}
            onSelectDoc={onSelectDoc}
            onImportDocs={onImportDocs}
            onImportPaths={onImportPaths}
            onDeleteDoc={onDeleteDoc}
            onReadDocContent={onReadDocContent}
          />
        </div>

        <div
          className={`split-resizer ${isResizing ? 'is-active' : ''}`}
          role="separator"
          aria-orientation="vertical"
          title="Kéo qua trái/phải để đổi độ rộng (bấm đúp để chia đều 50/50)"
          onMouseDown={(e) => {
            e.preventDefault();
            setIsResizing(true);
          }}
          onDoubleClick={() => setLeftWidthPercent(50)}
        >
          <GripVertical size={14} />
        </div>

        <div className="split-pane split-pane-right">
          {rightTab === 'notes' ? (
            <MarkdownNotesPanel
              subjectId={subject.id}
              notes={notes}
              activeNoteId={activeNoteId}
              onSelectNote={onSelectNote}
              onCreateNote={onCreateNote}
              onUpdateNote={onUpdateNote}
              onDeleteNote={onDeleteNote}
            />
          ) : (
            <section className="panel">
              <div className="panel-header">
                <div className="panel-title">
                  <Sparkles size={16} />
                  <span>Trợ lý AI đọc tài liệu</span>
                </div>
                <span className="step-badge">Gemini</span>
              </div>

              <AiAssistantPanel
                subjectName={subject.name}
                documentCount={documents.length}
                hasApiKey={hasApiKey}
                messages={chatMessages}
                isAsking={isAskingAi}
                onAsk={onAskAi}
                onClearChat={onClearChat}
                onOpenSettings={onOpenSettings}
                onOpenCitation={onOpenCitation}
                onSaveToNote={onSaveAnswerToNote}
                onNotify={onNotify}
              />
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

/** Ctrl + 1 / Ctrl + 2 để chuyển nhanh giữa Ghi chú và Trợ lý AI. */
function WorkspaceTabShortcuts({ onSwitch }: { onSwitch: (tab: RightTab) => void }) {
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === '1') {
        e.preventDefault();
        onSwitch('notes');
      } else if (e.key === '2') {
        e.preventDefault();
        onSwitch('ai');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onSwitch]);
  return null;
}
