import {
  createContext,
  PointerEvent as ReactPointerEvent,
  SyntheticEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { StickyNote, Trash2 } from 'lucide-react';
import { TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { Annotation } from '../types/studyflow';
import {
  collectTextSpans,
  findTextPosition,
  rectsBetween,
  TextPosition,
  TextSpan,
} from '../utils/textSnap';
import type { NewAnnotation } from '../utils/useAnnotations';

export type MarkTool = 'highlight' | 'underline' | 'pen' | 'note' | 'eraser';

export interface AnnotationContextValue {
  tool: MarkTool | null;
  color: string;
  itemsByPage: Map<number, Annotation[]>;
  openNoteId: string | null;
  onOpenNote: (id: string | null) => void;
  onAdd: (item: NewAnnotation) => string;
  onUpdate: (item: Annotation) => void;
  onRemove: (id: string, forget?: boolean) => void;
}

export const AnnotationContext = createContext<AnnotationContextValue | null>(null);

type Point = [number, number];
type Drag =
  | { mode: 'text'; spans: TextSpan[]; from: TextPosition }
  | { mode: 'line'; start: Point }
  | { mode: 'pen'; points: Point[] }
  | { mode: 'erase' };

/** Bấm cách chữ quá xa (hình vẽ, trang scan) → kẻ thẳng thay vì bám theo chữ. */
const TEXT_SNAP_DISTANCE = 22;
const MARKER_WIDTH = 0.022;
const PEN_WIDTH = 0.0035;
const MIN_STROKE_LENGTH = 6;
const MAX_PEN_POINTS = 4000;
const NOTE_PIN_SIZE = 26;
const NOTE_POPOVER = { width: 240, height: 172 };

const round = (value: number): number => Math.round(value * 1e5) / 1e5;
const stop = (e: SyntheticEvent) => e.stopPropagation();

interface AnnotationLayerProps {
  page: number;
  /** Kích thước trang đang hiện trên màn hình (pixel). */
  width: number;
  height: number;
  scale?: number;
  /** null = ảnh, không có lớp chữ để bám theo. */
  pdfDoc?: PDFDocumentProxy | null;
}

/** Lớp đánh dấu phủ lên 1 trang: vẽ các đánh dấu đã lưu và nhận thao tác vẽ mới. */
export function AnnotationLayer({
  page,
  width,
  height,
  scale = 1,
  pdfDoc = null,
}: AnnotationLayerProps) {
  const ctx = useContext(AnnotationContext);
  const tool = ctx?.tool ?? null;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const isDismissingNoteRef = useRef(false);
  const draftRef = useRef<NewAnnotation | null>(null);
  const [draft, setDraftState] = useState<NewAnnotation | null>(null);
  const setDraft = (next: NewAnnotation | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  // Chỉ dựng lớp chữ ẩn khi đang tô màu / gạch chân (đỡ nặng lúc đọc bình thường)
  const needsText = pdfDoc !== null && (tool === 'highlight' || tool === 'underline');
  useEffect(() => {
    const container = textRef.current;
    if (!needsText || !pdfDoc || !container) return;
    let cancelled = false;
    let layer: TextLayer | null = null;
    void (async () => {
      try {
        const pdfPage = await pdfDoc.getPage(page);
        if (cancelled) return;
        container.style.setProperty('--total-scale-factor', String(scale));
        layer = new TextLayer({
          textContentSource: pdfPage.streamTextContent(),
          container,
          viewport: pdfPage.getViewport({ scale }),
        });
        await layer.render();
      } catch (err) {
        if (!cancelled) console.warn(`[StudyFlow] Không dựng được lớp chữ trang ${page}:`, err);
      }
    })();
    return () => {
      cancelled = true;
      layer?.cancel();
      container.replaceChildren();
    };
  }, [needsText, pdfDoc, page, scale]);

  if (!ctx) return null;
  const items = ctx.itemsByPage.get(page) ?? [];

  const toPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect();
    const clamp = (v: number) => round(Math.max(0, Math.min(1, v)));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };

  const eraseAt = ([px, py]: Point) => {
    const hit = [...items].reverse().find((item) => isHit(item, px * width, py * height, width, height));
    if (hit) ctx.onRemove(hit.id);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!tool || e.button !== 0) return;
    isDismissingNoteRef.current = ctx.openNoteId !== null;
    if (tool === 'note') return; // giấy nhớ đặt lúc nhả chuột (handleClick)
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = toPoint(e);
    if (tool === 'eraser') {
      dragRef.current = { mode: 'erase' };
      eraseAt(point);
    } else if (tool === 'pen') {
      dragRef.current = { mode: 'pen', points: [point] };
    } else {
      const origin = rootRef.current!.getBoundingClientRect();
      const spans = textRef.current ? collectTextSpans(textRef.current, origin) : [];
      const from = findTextPosition(
        spans,
        origin,
        point[0] * width,
        point[1] * height,
        TEXT_SNAP_DISTANCE
      );
      dragRef.current = from ? { mode: 'text', spans, from } : { mode: 'line', start: point };
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !tool) return;
    const point = toPoint(e);
    const base = { page, color: ctx.color };
    if (drag.mode === 'erase') {
      eraseAt(point);
    } else if (drag.mode === 'pen') {
      const [lx, ly] = drag.points[drag.points.length - 1];
      const moved = Math.hypot((point[0] - lx) * width, (point[1] - ly) * height);
      if (moved < 1.5 || drag.points.length >= MAX_PEN_POINTS) return;
      drag.points.push(point);
      setDraft({ ...base, kind: 'pen', data: { points: [...drag.points], width: PEN_WIDTH } });
    } else if (drag.mode === 'line') {
      // Kéo gần ngang → kẻ thẳng ngang cho ngay ngắn
      const isFlat = Math.abs(point[1] - drag.start[1]) * height < 14;
      const end: Point = isFlat ? [point[0], drag.start[1]] : point;
      const isMarker = tool === 'highlight';
      setDraft({
        ...base,
        kind: isMarker ? 'marker' : 'pen',
        data: { points: [drag.start, end], width: isMarker ? MARKER_WIDTH : PEN_WIDTH },
      });
    } else {
      const origin = rootRef.current!.getBoundingClientRect();
      const to = findTextPosition(drag.spans, origin, point[0] * width, point[1] * height);
      if (!to) return;
      const rects = rectsBetween(drag.spans, origin, drag.from, to).map((r) => ({
        x: round(r.x / width),
        y: round(r.y / height),
        w: round(r.w / width),
        h: round(r.h / height),
      }));
      setDraft({ ...base, kind: tool === 'underline' ? 'underline' : 'highlight', data: { rects } });
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    const done = draftRef.current;
    setDraft(null);
    if (done && isWorthSaving(done, width, height)) ctx.onAdd(done);
  };

  const handleClick = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool !== 'note' || isDismissingNoteRef.current) return;
    ctx.onOpenNote(
      ctx.onAdd({ page, kind: 'note', color: ctx.color, data: { points: [toPoint(e)], text: '' } })
    );
  };

  return (
    <div ref={rootRef} className="annot-layer">
      <div ref={textRef} className="textLayer" aria-hidden="true" />
      <svg className="annot-marks" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        {items.map((item) => (
          <Mark key={item.id} item={item} width={width} height={height} />
        ))}
        {draft && <Mark item={draft} width={width} height={height} />}
      </svg>
      {tool && (
        <div
          className={`annot-surface is-${tool}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={handleClick}
        />
      )}
      {items.map((item) => {
        if (item.kind !== 'note' || !item.data.points) return null;
        const [x, y] = item.data.points[0];
        const left = Math.min(x * width, width - NOTE_PIN_SIZE);
        const top = Math.min(y * height, height - NOTE_PIN_SIZE);
        const isOpen = ctx.openNoteId === item.id;
        return (
          <div key={item.id}>
            <button
              type="button"
              className="annot-note-pin"
              style={{
                left,
                top,
                backgroundColor: item.color,
                pointerEvents: tool === null || tool === 'note' ? 'auto' : 'none',
              }}
              title={item.data.text || 'Giấy nhớ'}
              aria-label={`Giấy nhớ: ${item.data.text || 'chưa có nội dung'}`}
              onMouseDown={stop}
              onDoubleClick={stop}
              onClick={() => ctx.onOpenNote(isOpen ? null : item.id)}
            >
              <StickyNote size={15} />
            </button>
            {isOpen && (
              <NotePopover
                item={item}
                left={Math.max(4, Math.min(left, width - NOTE_POPOVER.width - 6))}
                top={
                  top + NOTE_PIN_SIZE + 6 + NOTE_POPOVER.height > height
                    ? Math.max(4, top - NOTE_POPOVER.height - 6)
                    : top + NOTE_PIN_SIZE + 6
                }
                onUpdate={ctx.onUpdate}
                onRemove={ctx.onRemove}
                onClose={() => ctx.onOpenNote(null)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Mark({
  item,
  width: W,
  height: H,
}: {
  item: NewAnnotation;
  width: number;
  height: number;
}) {
  const { rects = [], points = [], width: stroke = PEN_WIDTH } = item.data;
  if (item.kind === 'highlight') {
    // Độ trong đặt ở cả nhóm → 2 dòng chạm nhau không bị đậm lên
    return (
      <g fill={item.color} opacity={0.42}>
        {rects.map((r, i) => (
          <rect key={i} x={r.x * W} y={r.y * H} width={r.w * W} height={r.h * H} rx={2} />
        ))}
      </g>
    );
  }
  if (item.kind === 'underline') {
    return (
      <g stroke={item.color} strokeWidth={Math.max(1.5, W * 0.0028)} strokeLinecap="round">
        {rects.map((r, i) => (
          <line
            key={i}
            x1={r.x * W}
            x2={(r.x + r.w) * W}
            y1={(r.y + r.h) * H}
            y2={(r.y + r.h) * H}
          />
        ))}
      </g>
    );
  }
  if (item.kind === 'note') return null;
  const isMarker = item.kind === 'marker';
  return (
    <path
      d={smoothPath(points, W, H)}
      fill="none"
      stroke={item.color}
      strokeWidth={Math.max(1.5, stroke * W)}
      strokeLinecap={isMarker ? 'butt' : 'round'}
      strokeLinejoin="round"
      opacity={isMarker ? 0.42 : 1}
    />
  );
}

/** Nối các điểm bằng đường cong đi qua trung điểm → nét bút mượt, không gãy khúc. */
function smoothPath(points: Point[], W: number, H: number): string {
  if (points.length === 0) return '';
  const p = points.map(([x, y]) => [x * W, y * H]);
  if (p.length === 2) return `M${p[0]}L${p[1]}`;
  let d = `M${p[0]}`;
  for (let i = 1; i < p.length - 1; i += 1) {
    d += `Q${p[i]} ${(p[i][0] + p[i + 1][0]) / 2},${(p[i][1] + p[i + 1][1]) / 2}`;
  }
  return `${d}L${p[p.length - 1]}`;
}

function isWorthSaving(item: NewAnnotation, W: number, H: number): boolean {
  if (item.data.rects) return item.data.rects.length > 0;
  const points = item.data.points ?? [];
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot((points[i][0] - points[i - 1][0]) * W, (points[i][1] - points[i - 1][1]) * H);
  }
  return length >= MIN_STROKE_LENGTH;
}

function isHit(item: Annotation, x: number, y: number, W: number, H: number): boolean {
  const { rects = [], points = [], width: stroke = 0 } = item.data;
  if (item.kind === 'note') {
    const left = Math.min(points[0][0] * W, W - NOTE_PIN_SIZE);
    const top = Math.min(points[0][1] * H, H - NOTE_PIN_SIZE);
    return x >= left && x <= left + NOTE_PIN_SIZE && y >= top && y <= top + NOTE_PIN_SIZE;
  }
  if (rects.some((r) => x >= r.x * W - 3 && x <= (r.x + r.w) * W + 3 && y >= r.y * H - 3 && y <= (r.y + r.h) * H + 5)) {
    return true;
  }
  const reach = (stroke * W) / 2 + 6;
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = [points[i - 1][0] * W, points[i - 1][1] * H];
    const [bx, by] = [points[i][0] * W, points[i][1] * H];
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2)) : 0;
    if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= reach) return true;
  }
  return false;
}

interface NotePopoverProps {
  item: Annotation;
  left: number;
  top: number;
  onUpdate: (item: Annotation) => void;
  onRemove: (id: string, forget?: boolean) => void;
  onClose: () => void;
}

/** Ô viết giấy nhớ: tự lưu khi ngừng gõ, bấm ra ngoài để đóng, để trống thì tự bỏ. */
function NotePopover({ item, left, top, onUpdate, onRemove, onClose }: NotePopoverProps) {
  const [text, setText] = useState(item.data.text ?? '');
  const boxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const saveRef = useRef(() => undefined as void);
  saveRef.current = () => {
    if (text !== (item.data.text ?? '')) onUpdate({ ...item, data: { ...item.data, text } });
  };
  const closeRef = useRef(() => undefined as void);
  closeRef.current = () => {
    if (text.trim()) saveRef.current();
    else onRemove(item.id, true);
    onClose();
  };

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    // Nghe ở pha nổi bọt: trang bên dưới kịp biết giấy nhớ đang mở nên không đặt thêm tờ mới
    const handleOutside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) closeRef.current();
    };
    const handleUnload = () => saveRef.current();
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => saveRef.current(), 400);
    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <div
      ref={boxRef}
      className="annot-note-popover"
      style={{ left, top, width: NOTE_POPOVER.width, height: NOTE_POPOVER.height, borderTopColor: item.color }}
      onMouseDown={stop}
      onDoubleClick={stop}
      onKeyDown={(e) => {
        e.stopPropagation(); // không để phím F, +, - ... điều khiển trình xem
        if (e.key === 'Escape') closeRef.current();
      }}
    >
      <textarea
        ref={inputRef}
        value={text}
        maxLength={5000}
        placeholder="Viết ghi nhớ tại đây..."
        onChange={(e) => setText(e.target.value)}
      />
      <div className="annot-note-actions">
        <button
          type="button"
          className="row-icon-btn is-danger"
          title="Xóa giấy nhớ"
          aria-label="Xóa giấy nhớ"
          onClick={() => {
            onRemove(item.id);
            onClose();
          }}
        >
          <Trash2 size={14} />
        </button>
        <button type="button" className="mini-text-btn" onClick={() => closeRef.current()}>
          Xong
        </button>
      </div>
    </div>
  );
}
