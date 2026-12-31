import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { FilePlus, FileText, Image as ImageIcon, Loader2, Trash2 } from 'lucide-react';
import { DocumentItem } from '../types/studyflow';
import { isImageDoc, isPagedDoc } from '../utils/docTypes';

interface DocumentTabsProps {
  documents: DocumentItem[];
  activeDocId: string | null;
  isImporting: boolean;
  onImportDocs: () => Promise<void>;
  onSelectDoc: (docId: string) => void;
  onDeleteDoc: (doc: DocumentItem) => Promise<void>;
  /** Nhận danh sách id theo thứ tự mới. */
  onReorderDocs: (orderedIds: string[]) => void;
}

interface DragState {
  docId: string;
  /** Vị trí khe sẽ thả vào: 0 = trước thẻ đầu, length = sau thẻ cuối. */
  toIndex: number;
  x: number;
  y: number;
}

/** Phải kéo quá ngần này pixel mới tính là đổi chỗ (bấm thường vẫn mở tài liệu). */
const DRAG_THRESHOLD = 6;
const EDGE_SCROLL_ZONE = 36;

/** Dãy thẻ tài liệu: bấm để mở, giữ chuột kéo ngang để đổi thứ tự (giống sheet Excel). */
export function DocumentTabs({
  documents,
  activeDocId,
  isImporting,
  onImportDocs,
  onSelectDoc,
  onDeleteDoc,
  onReorderDocs,
}: DocumentTabsProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const cancelDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cancelDragRef.current?.(), []);

  /** Chuyển tài liệu vào khe "toIndex"; bỏ qua nếu vị trí không đổi. */
  const moveDoc = (docId: string, toIndex: number) => {
    const from = documents.findIndex((d) => d.id === docId);
    if (from === -1) return;
    const target = toIndex > from ? toIndex - 1 : toIndex;
    if (target === from || target < 0 || target >= documents.length) return;
    const ids = documents.map((d) => d.id);
    ids.splice(from, 1);
    ids.splice(target, 0, docId);
    onReorderDocs(ids);
  };

  const dropIndexAt = (clientX: number): number => {
    const chips = scrollRef.current?.querySelectorAll<HTMLElement>('[data-doc-chip]') ?? [];
    for (let i = 0; i < chips.length; i += 1) {
      const rect = chips[i].getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return i;
    }
    return chips.length;
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLElement>, docId: string) => {
    if (e.button !== 0 || documents.length < 2) return;
    const startX = e.clientX;
    const pointer = { x: e.clientX, y: e.clientY };
    let started = false;
    let toIndex = 0;
    let scrollTimer = 0;

    const update = () => {
      toIndex = dropIndexAt(pointer.x);
      setDrag({ docId, toIndex, x: pointer.x, y: pointer.y });
    };
    // Kéo sát mép → tự cuộn dãy thẻ để tới được các tài liệu đang khuất
    const autoScroll = () => {
      const box = scrollRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const before = box.scrollLeft;
      if (pointer.x < rect.left + EDGE_SCROLL_ZONE) box.scrollLeft -= 10;
      else if (pointer.x > rect.right - EDGE_SCROLL_ZONE) box.scrollLeft += 10;
      if (box.scrollLeft !== before) update();
    };
    const handleMove = (ev: PointerEvent) => {
      pointer.x = ev.clientX;
      pointer.y = ev.clientY;
      if (!started) {
        if (Math.abs(pointer.x - startX) < DRAG_THRESHOLD) return;
        started = true;
        document.body.classList.add('is-dragging-doc');
        scrollTimer = window.setInterval(autoScroll, 16);
      }
      update();
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('keydown', handleKey, true);
      window.clearInterval(scrollTimer);
      document.body.classList.remove('is-dragging-doc');
      cancelDragRef.current = null;
      if (!started) return;
      setDrag(null);
      // Thả chuột xong trình duyệt còn gửi 1 lần "click" → không coi là bấm mở tài liệu
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (commit) moveDoc(docId, toIndex);
    };
    const handleUp = () => finish(true);
    const handleCancel = () => finish(false);
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !started) return;
      ev.preventDefault();
      finish(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('keydown', handleKey, true);
    cancelDragRef.current = handleCancel;
  };

  const dragFrom = drag ? documents.findIndex((d) => d.id === drag.docId) : -1;
  const showDropMark =
    drag !== null && drag.toIndex !== dragFrom && drag.toIndex !== dragFrom + 1;
  const draggedDoc = dragFrom >= 0 ? documents[dragFrom] : null;

  return (
    <div className="notes-tabbar">
      <div
        ref={scrollRef}
        className="notes-tabs-scroll doc-tabs-scroll"
        // Lăn chuột trên dãy thẻ → cuộn ngang tới các tài liệu đang khuất
        onWheel={(e) => {
          if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {documents.map((doc, index) => {
          const isImg = isImageDoc(doc.ext);
          const isPaged = isPagedDoc(doc.ext);
          const classes = ['doc-chip'];
          if (activeDocId === doc.id) classes.push('is-active');
          if (drag?.docId === doc.id) classes.push('is-dragging');
          if (showDropMark && drag.toIndex === index) classes.push('is-drop-before');
          if (showDropMark && drag.toIndex === documents.length && index === documents.length - 1) {
            classes.push('is-drop-after');
          }
          const size = isImg ? 'Ảnh' : `${doc.pageCount} ${isPaged ? 'trang' : 'đoạn'}`;
          return (
            <div key={doc.id} data-doc-chip={doc.id} className={classes.join(' ')}>
              <button
                type="button"
                className="doc-chip-btn"
                onPointerDown={(e) => handlePointerDown(e, doc.id)}
                onClick={() => {
                  if (!suppressClickRef.current) onSelectDoc(doc.id);
                }}
                onKeyDown={(e) => {
                  if (!e.altKey) return;
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    moveDoc(doc.id, index - 1);
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    moveDoc(doc.id, index + 2);
                  }
                }}
                title={`${doc.name} (${size})${documents.length > 1 ? '\nGiữ chuột và kéo để đổi thứ tự' : ''}`}
              >
                {isImg ? <ImageIcon size={12} /> : <FileText size={12} />}
                <span className="doc-chip-name">{doc.name}</span>
                {isPaged && <span className="doc-chip-pages">{doc.pageCount} tr</span>}
              </button>
              <button
                type="button"
                className="doc-chip-del"
                title="Xóa tài liệu này"
                aria-label={`Xóa ${doc.name}`}
                onClick={() => void onDeleteDoc(doc)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="add-note-btn add-doc-btn"
        onClick={() => void onImportDocs()}
        disabled={isImporting}
        title="Thêm file PDF, Word, ảnh hoặc văn bản (hoặc kéo-thả file vào khung này)"
      >
        {isImporting ? <Loader2 size={14} className="spin" /> : <FilePlus size={14} />}
        <span>{isImporting ? 'Đang xử lý...' : 'Thêm tài liệu'}</span>
      </button>

      {drag && draggedDoc && (
        <div className="doc-drag-ghost" style={{ left: drag.x + 12, top: drag.y + 10 }}>
          <FileText size={12} />
          <span>{draggedDoc.name}</span>
        </div>
      )}
    </div>
  );
}
