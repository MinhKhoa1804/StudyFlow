import { MouseEvent as ReactMouseEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { readStorage, writeStorage } from '../utils/storage';

const WIDTH_KEY = 'studyflow.sidebarWidth';
const DEFAULT_WIDTH = 258;
const MIN_WIDTH = 210;
const MAX_WIDTH = 440;
/** Kéo hẹp hơn mức này → ẩn hẳn cột môn học. */
const COLLAPSE_AT = 120;

interface ResizableSidebarProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  children: ReactNode;
}

/** Cột môn học: ẩn / hiện bằng nút trên thanh đầu, kéo mép để đổi độ rộng, kéo sát trái để ẩn. */
export function ResizableSidebar({ isOpen, onOpenChange, children }: ResizableSidebarProps) {
  const [width, setWidth] = useState(() => {
    const saved = Number(readStorage(WIDTH_KEY));
    return saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : DEFAULT_WIDTH;
  });
  const [isResizing, setIsResizing] = useState(false);
  /** Độ rộng trước khi kéo, để ẩn cột rồi hiện lại vẫn như cũ. */
  const startWidthRef = useRef(width);

  useEffect(() => writeStorage(WIDTH_KEY, String(width)), [width]);

  useEffect(() => {
    if (!isResizing) return;
    document.body.classList.add('is-resizing-x');
    const handleMove = (e: MouseEvent) => {
      if (e.clientX < COLLAPSE_AT) {
        onOpenChange(false);
        setWidth(startWidthRef.current);
        return;
      }
      onOpenChange(true);
      setWidth(Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, e.clientX))));
    };
    const handleUp = () => setIsResizing(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      document.body.classList.remove('is-resizing-x');
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [isResizing, onOpenChange]);

  const handleMouseDown = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startWidthRef.current = width;
    setIsResizing(true);
  };

  return (
    <>
      <div
        className="sidebar-slot"
        style={{ width: isOpen ? width : 0 }}
        // Ẩn cột thì phím Tab cũng không nhảy vào các nút bên trong
        inert={!isOpen}
      >
        {children}
      </div>
      {isOpen && (
        <div
          className={`sidebar-resizer ${isResizing ? 'is-active' : ''}`}
          role="separator"
          aria-orientation="vertical"
          title="Kéo để đổi độ rộng cột môn học (bấm đúp để về mặc định)"
          onMouseDown={handleMouseDown}
          onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        />
      )}
    </>
  );
}
