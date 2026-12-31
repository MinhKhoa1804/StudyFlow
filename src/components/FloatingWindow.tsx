import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { readStorage, writeStorage } from '../utils/storage';

const STORAGE_KEY = 'studyflow.floatPanel';
const MIN_WIDTH = 320;
const MIN_HEIGHT = 300;
const EDGE_GAP = 8;
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v));

/** Luôn giữ khung nằm trọn trong cửa sổ app, kể cả khi cửa sổ bị thu nhỏ. */
function fitInWindow(box: Box): Box {
  const w = clamp(box.w, MIN_WIDTH, window.innerWidth - EDGE_GAP * 2);
  const h = clamp(box.h, MIN_HEIGHT, window.innerHeight - EDGE_GAP * 2);
  return {
    w,
    h,
    x: clamp(box.x, EDGE_GAP, window.innerWidth - w - EDGE_GAP),
    y: clamp(box.y, EDGE_GAP, window.innerHeight - h - EDGE_GAP),
  };
}

function loadBox(): Box {
  try {
    const saved = JSON.parse(readStorage(STORAGE_KEY) ?? '') as Box;
    if ([saved.x, saved.y, saved.w, saved.h].every(Number.isFinite)) return fitInWindow(saved);
  } catch {
    // Chưa lưu lần nào → dùng vị trí mặc định ở góc dưới bên phải
  }
  const w = 400;
  const h = Math.min(540, window.innerHeight - 150);
  return fitInWindow({ w, h, x: window.innerWidth - w - 28, y: window.innerHeight - h - 24 });
}

/** Khung nổi trên tài liệu: nắm phần có [data-drag-handle] để di chuyển, kéo mép / góc để đổi cỡ. */
export function FloatingWindow({ label, children }: { label: string; children: ReactNode }) {
  const [box, setBox] = useState(loadBox);
  const boxRef = useRef(box);
  boxRef.current = box;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const handleResize = () => setBox((prev) => fitInWindow(prev));
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      cleanupRef.current?.();
    };
  }, []);

  const startDrag = (e: ReactPointerEvent, compute: (dx: number, dy: number, start: Box) => Box) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = boxRef.current;
    const origin = { x: e.clientX, y: e.clientY };
    document.body.classList.add('is-moving-float');
    const handleMove = (ev: PointerEvent) =>
      setBox(compute(ev.clientX - origin.x, ev.clientY - origin.y, start));
    const finish = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.classList.remove('is-moving-float');
      cleanupRef.current = null;
      writeStorage(STORAGE_KEY, JSON.stringify(boxRef.current));
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    cleanupRef.current = finish;
  };

  const handlePointerDown = (e: ReactPointerEvent) => {
    const target = e.target as Element;
    if (!target.closest('[data-drag-handle]') || target.closest('button, input, textarea')) return;
    startDrag(e, (dx, dy, start) => fitInWindow({ ...start, x: start.x + dx, y: start.y + dy }));
  };

  const handleResizeDown = (e: ReactPointerEvent, edge: (typeof EDGES)[number]) => {
    startDrag(e, (dx, dy, start) => {
      let { x, y, w, h } = start;
      if (edge.includes('e')) w = clamp(w + dx, MIN_WIDTH, window.innerWidth - x - EDGE_GAP);
      if (edge.includes('s')) h = clamp(h + dy, MIN_HEIGHT, window.innerHeight - y - EDGE_GAP);
      if (edge.includes('w')) {
        x = clamp(x + dx, EDGE_GAP, start.x + start.w - MIN_WIDTH);
        w = start.x + start.w - x;
      }
      if (edge.includes('n')) {
        y = clamp(y + dy, EDGE_GAP, start.y + start.h - MIN_HEIGHT);
        h = start.y + start.h - y;
      }
      return { x, y, w, h };
    });
  };

  return (
    <div
      className="floating-window"
      role="dialog"
      aria-label={label}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      onPointerDown={handlePointerDown}
    >
      {children}
      {EDGES.map((edge) => (
        <div
          key={edge}
          className={`float-edge is-${edge}`}
          onPointerDown={(e) => handleResizeDown(e, edge)}
        />
      ))}
    </div>
  );
}
