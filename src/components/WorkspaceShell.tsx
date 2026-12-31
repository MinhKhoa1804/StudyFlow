import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Columns2,
  GripHorizontal,
  GripVertical,
  Loader2,
  Minus,
  NotebookPen,
  PanelRight,
  PictureInPicture2,
  Rows2,
  Sparkles,
} from 'lucide-react';
import { AiAssistantPanel } from './AiAssistantPanel';
import { DocumentsPanel } from './DocumentsPanel';
import { FloatingWindow } from './FloatingWindow';
import { MarkdownNotesPanel } from './MarkdownNotesPanel';
import { ScopeSwitch } from './ScopeSwitch';
import {
  AiCitation,
  ChatMessage,
  DocJumpRequest,
  DocumentContent,
  DocumentItem,
  Note,
  StudyScope,
  Subject,
  UpdateNoteInput,
} from '../types/studyflow';
import { readStorage, useStoredFlag, writeStorage } from '../utils/storage';

type StudyTab = 'notes' | 'ai';
/** row = tài liệu bên trái, ghi chú bên phải; column = tài liệu ở trên, ghi chú ở dưới. */
type SplitDirection = 'row' | 'column';

const DIRECTION_STORAGE_KEY = 'studyflow.splitDirection';
const SPLIT_STORAGE_KEYS: Record<SplitDirection, string> = {
  row: 'studyflow.splitPercent',
  column: 'studyflow.splitPercentColumn',
};
const TAB_STORAGE_KEY = 'studyflow.rightTab';
const FLOAT_OPEN_STORAGE_KEY = 'studyflow.floatOpen';
const MIN_SPLIT = 20;
const MAX_SPLIT = 80;
const DEFAULT_SPLIT: Record<SplitDirection, number> = { row: 50, column: 62 };

interface WorkspaceShellProps {
  subject: Subject | null;
  isLoadingWorkspace: boolean;
  /** true = Ghi chú / AI là thanh bên; false = khung nổi trên tài liệu. */
  isStudyPanelDocked: boolean;
  onStudyPanelDockedChange: (isDocked: boolean) => void;
  scope: StudyScope;
  sessionKey: string;
  scopeCounts: {
    docNotes: number;
    subjectNotes: number;
    docChats: number;
    subjectChats: number;
  };
  onChangeScope: (scope: StudyScope) => void;
  notes: Note[];
  activeNoteId: string | null;
  documents: DocumentItem[];
  activeDocId: string | null;
  isImportingDocs: boolean;
  jumpRequest: DocJumpRequest | null;
  chatMessages: ChatMessage[];
  isAskingAi: boolean;
  aiProviderName: string;
  hasApiKey: boolean;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => Promise<void>;
  onUpdateNote: (noteId: string, input: UpdateNoteInput) => Promise<void>;
  onDeleteNote: (note: Note) => Promise<void>;
  onMoveNote: (note: Note) => Promise<void>;
  onSelectDoc: (docId: string) => void;
  onImportDocs: () => Promise<void>;
  onImportPaths: (paths: string[]) => Promise<void>;
  onDeleteDoc: (doc: DocumentItem) => Promise<void>;
  onReorderDocs: (orderedIds: string[]) => void;
  onReadDocContent: (docId: string) => Promise<DocumentContent | null>;
  onAskAi: (question: string) => Promise<void>;
  onClearChat: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenCreateSubject: () => void;
  onOpenCitation: (citation: AiCitation) => void;
  onSaveAnswerToNote: (message: ChatMessage) => Promise<void>;
  onNotify: (text: string) => void;
  onError: (text: string) => void;
}

function loadSplit(direction: SplitDirection): number {
  const saved = Number(readStorage(SPLIT_STORAGE_KEYS[direction]));
  return saved >= MIN_SPLIT && saved <= MAX_SPLIT ? saved : DEFAULT_SPLIT[direction];
}

export function WorkspaceShell({
  subject,
  isLoadingWorkspace,
  isStudyPanelDocked,
  onStudyPanelDockedChange,
  scope,
  sessionKey,
  scopeCounts,
  onChangeScope,
  notes,
  activeNoteId,
  documents,
  activeDocId,
  isImportingDocs,
  jumpRequest,
  chatMessages,
  isAskingAi,
  aiProviderName,
  hasApiKey,
  onSelectNote,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onMoveNote,
  onSelectDoc,
  onImportDocs,
  onImportPaths,
  onDeleteDoc,
  onReorderDocs,
  onReadDocContent,
  onAskAi,
  onClearChat,
  onOpenSettings,
  onOpenCreateSubject,
  onOpenCitation,
  onSaveAnswerToNote,
  onNotify,
  onError,
}: WorkspaceShellProps) {
  const [studyTab, setStudyTab] = useState<StudyTab>(() =>
    readStorage(TAB_STORAGE_KEY) === 'ai' ? 'ai' : 'notes'
  );
  const [direction, setDirection] = useState<SplitDirection>(() =>
    readStorage(DIRECTION_STORAGE_KEY) === 'column' ? 'column' : 'row'
  );
  const [splitPercents, setSplitPercents] = useState<Record<SplitDirection, number>>(() => ({
    row: loadSplit('row'),
    column: loadSplit('column'),
  }));
  const [isResizing, setIsResizing] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const [isDocFullscreen, setIsDocFullscreen] = useState(false);
  /** Khung nổi đang mở, hay đã thu nhỏ thành 2 nút ở góc. */
  const [isFloatOpen, setIsFloatOpen] = useStoredFlag(FLOAT_OPEN_STORAGE_KEY, true);
  /** Xem toàn màn hình khi đang ghim thanh bên: mặc định chỉ hiện 2 nút nhỏ. */
  const [isFullscreenFloatOpen, setIsFullscreenFloatOpen] = useState(false);
  const isFloating = !isStudyPanelDocked || isDocFullscreen;
  const isWindowOpen = isStudyPanelDocked ? isFullscreenFloatOpen : isFloatOpen;
  const setWindowOpen = isStudyPanelDocked ? setIsFullscreenFloatOpen : setIsFloatOpen;

  const handleFullscreenChange = useCallback((next: boolean) => {
    setIsDocFullscreen(next);
    setIsFullscreenFloatOpen(false);
  }, []);

  // Vừa ẩn thanh bên → mở sẵn khung nổi để người dùng thấy ghi chú / AI chuyển đi đâu
  const wasDockedRef = useRef(isStudyPanelDocked);
  useEffect(() => {
    if (wasDockedRef.current && !isStudyPanelDocked) setIsFloatOpen(true);
    wasDockedRef.current = isStudyPanelDocked;
  }, [isStudyPanelDocked, setIsFloatOpen]);

  const splitPercent = splitPercents[direction];

  useEffect(() => {
    writeStorage(DIRECTION_STORAGE_KEY, direction);
    writeStorage(SPLIT_STORAGE_KEYS.row, String(splitPercents.row));
    writeStorage(SPLIT_STORAGE_KEYS.column, String(splitPercents.column));
  }, [direction, splitPercents]);

  useEffect(() => writeStorage(TAB_STORAGE_KEY, studyTab), [studyTab]);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const rawPercent =
        direction === 'row'
          ? ((e.clientX - rect.left) / rect.width) * 100
          : ((e.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, Number(rawPercent.toFixed(1))));
      setSplitPercents((prev) => ({ ...prev, [direction]: clamped }));
    };
    const handleMouseUp = () => setIsResizing(false);

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, direction]);

  const openTab = (tab: StudyTab) => {
    setStudyTab(tab);
    if (isFloating) setWindowOpen(true);
  };
  const openTabRef = useRef(openTab);
  openTabRef.current = openTab;

  // Ctrl + 1 / Ctrl + 2 để mở nhanh Ghi chú / Trợ lý AI
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || (e.key !== '1' && e.key !== '2')) return;
      e.preventDefault();
      openTabRef.current(e.key === '1' ? 'notes' : 'ai');
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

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

  const activeDoc = documents.find((d) => d.id === activeDocId) ?? documents[0] ?? null;
  const renderScopeSwitch = (docCount: number, subjectCount: number, unit: string) =>
    activeDoc ? (
      <ScopeSwitch
        scope={scope}
        documentName={activeDoc.name}
        documentCount={docCount}
        subjectCount={subjectCount}
        unit={unit}
        onChange={onChangeScope}
      />
    ) : null;

  const renderTab = (tab: StudyTab) => {
    const isActive = studyTab === tab;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={isActive}
        className={`mode-pill-btn ${isActive ? 'is-active' : ''}`}
        onClick={() => setStudyTab(tab)}
        title={tab === 'notes' ? 'Ghi chú (Ctrl + 1)' : 'Trợ lý AI (Ctrl + 2)'}
      >
        {tab === 'notes' ? <NotebookPen size={15} /> : <Sparkles size={15} />}
        <span>{tab === 'notes' ? 'Ghi chú' : 'Trợ lý AI'}</span>
        {tab === 'ai' && chatMessages.length > 0 && (
          <span className="tab-count-badge">{chatMessages.length}</span>
        )}
      </button>
    );
  };

  // Chỉ hiện ở đúng 1 nơi (thanh bên HOẶC khung nổi) để 2 bản không ghi đè ghi chú của nhau
  const studyPanel = (
    <section className="panel study-panel">
      <div className="study-panel-header" data-drag-handle={isFloating || undefined}>
        <div className="workspace-mode-switcher" role="tablist" aria-label="Ghi chú hoặc Trợ lý AI">
          {renderTab('notes')}
          {renderTab('ai')}
        </div>

        <div className="study-panel-controls">
          {isFloating ? (
            <>
              {!isStudyPanelDocked && !isDocFullscreen && (
                <button
                  type="button"
                  className="row-icon-btn is-dock-btn"
                  onClick={() => onStudyPanelDockedChange(true)}
                  title="Gắn lại thành thanh bên (Alt + 2)"
                  aria-label="Gắn lại thành thanh bên"
                >
                  <PanelRight size={16} />
                </button>
              )}
              <button
                type="button"
                className="row-icon-btn is-minimize-btn"
                onClick={() => setWindowOpen(false)}
                title="Thu nhỏ thành nút ở góc"
                aria-label="Thu nhỏ khung nổi"
              >
                <Minus size={16} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="row-icon-btn layout-toggle-btn"
                onClick={() => setDirection((d) => (d === 'row' ? 'column' : 'row'))}
                title={
                  direction === 'row'
                    ? 'Xếp tài liệu ở trên, ghi chú / AI ở dưới'
                    : 'Xếp tài liệu bên trái, ghi chú / AI bên phải'
                }
                aria-label={direction === 'row' ? 'Xếp trên / dưới' : 'Xếp trái / phải'}
              >
                {direction === 'row' ? <Rows2 size={16} /> : <Columns2 size={16} />}
              </button>
              <button
                type="button"
                className="row-icon-btn is-float-btn"
                onClick={() => onStudyPanelDockedChange(false)}
                title="Ẩn thanh này, chuyển thành khung nổi trên tài liệu (Alt + 2)"
                aria-label="Chuyển thành khung nổi"
              >
                <PictureInPicture2 size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      {studyTab === 'notes' ? (
        <MarkdownNotesPanel
          subjectId={subject.id}
          scope={scope}
          scopeSwitch={renderScopeSwitch(scopeCounts.docNotes, scopeCounts.subjectNotes, 'ghi chú')}
          hasActiveDoc={activeDoc !== null}
          subjectNoteCount={scopeCounts.subjectNotes}
          onShowSubjectNotes={() => onChangeScope('subject')}
          onMoveNote={onMoveNote}
          notes={notes}
          activeNoteId={activeNoteId}
          onSelectNote={onSelectNote}
          onCreateNote={onCreateNote}
          onUpdateNote={onUpdateNote}
          onDeleteNote={onDeleteNote}
        />
      ) : (
        <>
          <div className="panel-header">
            {renderScopeSwitch(scopeCounts.docChats, scopeCounts.subjectChats, 'câu hỏi') ?? (
              <div className="panel-title">
                <span>Hỏi đáp chung của môn</span>
              </div>
            )}
            <button
              type="button"
              className="step-badge is-provider"
              onClick={onOpenSettings}
              title="Đổi hãng AI hoặc model"
            >
              {aiProviderName}
            </button>
          </div>
          <AiAssistantPanel
            key={sessionKey}
            sessionKey={sessionKey}
            focusDocName={scope === 'document' ? activeDoc?.name ?? null : null}
            subjectName={subject.name}
            documentCount={documents.length}
            aiProviderName={aiProviderName}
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
        </>
      )}
    </section>
  );

  return (
    <main className={`workspace ${isResizing ? `is-resizing is-${direction}` : ''}`}>
      <div ref={splitContainerRef} className={`split-flex is-${direction}`}>
        <div
          className="split-pane"
          style={{ flex: isStudyPanelDocked ? `0 1 ${splitPercent}%` : '1 1 auto' }}
        >
          <DocumentsPanel
            documents={documents}
            activeDocId={activeDocId}
            isImporting={isImportingDocs}
            isLoadingList={isLoadingWorkspace}
            jumpRequest={jumpRequest}
            onSelectDoc={onSelectDoc}
            onImportDocs={onImportDocs}
            onImportPaths={onImportPaths}
            onDeleteDoc={onDeleteDoc}
            onReorderDocs={onReorderDocs}
            onReadDocContent={onReadDocContent}
            onFullscreenChange={handleFullscreenChange}
            onError={onError}
          />
        </div>

        {isStudyPanelDocked && (
          <>
            <div
              className={`split-resizer ${isResizing ? 'is-active' : ''}`}
              role="separator"
              aria-orientation={direction === 'row' ? 'vertical' : 'horizontal'}
              title={
                direction === 'row'
                  ? 'Kéo qua trái/phải để đổi độ rộng (bấm đúp để chia đều)'
                  : 'Kéo lên/xuống để đổi chiều cao (bấm đúp để về mặc định)'
              }
              onMouseDown={(e) => {
                e.preventDefault();
                setIsResizing(true);
              }}
              onDoubleClick={() =>
                setSplitPercents((prev) => ({ ...prev, [direction]: DEFAULT_SPLIT[direction] }))
              }
            >
              {direction === 'row' ? <GripVertical size={14} /> : <GripHorizontal size={14} />}
            </div>
            <div className="split-pane split-pane-right">{!isDocFullscreen && studyPanel}</div>
          </>
        )}
      </div>

      {isFloating &&
        (isWindowOpen ? (
          <FloatingWindow label="Ghi chú và Trợ lý AI">{studyPanel}</FloatingWindow>
        ) : (
          <div className="floating-pills">
            <button type="button" onClick={() => openTab('notes')} title="Mở Ghi chú (Ctrl + 1)">
              <NotebookPen size={16} />
              <span>Ghi chú</span>
            </button>
            <button type="button" onClick={() => openTab('ai')} title="Mở Trợ lý AI (Ctrl + 2)">
              {isAskingAi ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
              <span>Trợ lý AI</span>
            </button>
          </div>
        ))}
    </main>
  );
}
