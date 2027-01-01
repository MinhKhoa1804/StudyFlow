import { Eraser, Hand, Highlighter, Pencil, StickyNote, Underline, Undo2, X } from 'lucide-react';
import type { MarkTool } from './AnnotationLayer';

export const MARK_COLORS = [
  { value: '#facc15', label: 'Vàng' },
  { value: '#4ade80', label: 'Xanh lá' },
  { value: '#38bdf8', label: 'Xanh dương' },
  { value: '#f472b6', label: 'Hồng' },
  { value: '#ef4444', label: 'Đỏ' },
];

const TOOLS: { id: MarkTool; label: string; hint: string; key: string; icon: typeof Hand }[] = [
  { id: 'highlight', label: 'Tô màu', hint: 'Kéo qua dòng chữ để tô màu', key: 'H', icon: Highlighter },
  { id: 'underline', label: 'Gạch chân', hint: 'Kéo qua dòng chữ để gạch chân', key: 'U', icon: Underline },
  { id: 'pen', label: 'Bút vẽ', hint: 'Giữ chuột và vẽ tự do', key: 'P', icon: Pencil },
  { id: 'note', label: 'Giấy nhớ', hint: 'Bấm vào chỗ muốn dán giấy nhớ', key: 'N', icon: StickyNote },
  { id: 'eraser', label: 'Tẩy', hint: 'Bấm hoặc kéo qua đánh dấu để xóa', key: 'E', icon: Eraser },
];

export const MARK_TOOL_KEYS = new Map(TOOLS.map((t) => [t.key.toLowerCase(), t.id]));

interface AnnotationToolbarProps {
  tool: MarkTool | null;
  color: string;
  canUndo: boolean;
  onSelectTool: (tool: MarkTool | null) => void;
  onSelectColor: (color: string) => void;
  onUndo: () => void;
  onClose: () => void;
}

export function AnnotationToolbar({
  tool,
  color,
  canUndo,
  onSelectTool,
  onSelectColor,
  onUndo,
  onClose,
}: AnnotationToolbarProps) {
  return (
    <div className="annot-toolbar" role="toolbar" aria-label="Công cụ đánh dấu">
      <button
        type="button"
        className={`annot-tool-btn ${tool === null ? 'is-active' : ''}`}
        title="Di chuyển trang (tạm ngừng đánh dấu)"
        aria-pressed={tool === null}
        onClick={() => onSelectTool(null)}
      >
        <Hand size={15} />
      </button>
      {TOOLS.map(({ id, label, hint, key, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className={`annot-tool-btn ${tool === id ? 'is-active' : ''}`}
          title={`${label} — ${hint} (phím ${key})`}
          aria-pressed={tool === id}
          onClick={() => onSelectTool(id)}
        >
          <Icon size={15} />
          <span>{label}</span>
        </button>
      ))}

      {tool !== null && tool !== 'eraser' && (
        <div className="annot-colors" role="group" aria-label="Màu">
          {MARK_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`annot-color-btn ${color === c.value ? 'is-active' : ''}`}
              style={{ backgroundColor: c.value }}
              title={c.label}
              aria-label={`Màu ${c.label}`}
              aria-pressed={color === c.value}
              onClick={() => onSelectColor(c.value)}
            />
          ))}
        </div>
      )}

      <button
        type="button"
        className="annot-tool-btn"
        title="Hoàn tác (Ctrl + Z)"
        aria-label="Hoàn tác"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 size={15} />
      </button>
      <button
        type="button"
        className="annot-tool-btn is-close"
        title="Đóng thanh đánh dấu (Esc)"
        aria-label="Đóng thanh đánh dấu"
        onClick={onClose}
      >
        <X size={15} />
      </button>
    </div>
  );
}
