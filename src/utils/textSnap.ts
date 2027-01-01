import {
  Box,
  groupTextRows,
  isBracketPart,
  isFloatingSymbol,
  TextLine,
  TextPiece,
  TextRow,
} from './textLines';

/**
 * Tìm chữ dưới con trỏ trong lớp chữ ẩn của PDF.js để tô màu / gạch chân bám đúng dòng chữ.
 * Không dùng cách bôi đen của trình duyệt vì kéo ra chỗ trống nó sẽ chọn nhầm cả trang.
 */
export interface TextSpan extends TextPiece {
  node: Text;
  row: TextRow;
}

export interface TextPosition {
  index: number;
  offset: number;
}

export interface PageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Mọi tọa độ tính theo pixel từ góc trên trái của trang. */
export function collectTextSpans(layer: HTMLElement, origin: DOMRect): TextSpan[] {
  const pieces: Omit<TextSpan, 'row'>[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.data.trim() || isBracketPart(node.data)) continue;
    range.selectNodeContents(node);
    const box = boxOf(range, origin);
    if (box.right <= box.left || box.bottom <= box.top) continue;
    pieces.push({
      node,
      ...box,
      isFloating: isFloatingSymbol(node.data, node.parentElement?.style.fontFamily ?? ''),
    });
  }
  const rows = groupTextRows(pieces);
  return pieces.map((piece, i) => ({ ...piece, row: rows[i] }));
}

function boxOf(range: Range, origin: DOMRect): Box {
  const r = range.getBoundingClientRect();
  return {
    left: r.left - origin.left,
    right: r.right - origin.left,
    top: r.top - origin.top,
    bottom: r.bottom - origin.top,
  };
}

export function findTextPosition(
  spans: TextSpan[],
  origin: DOMRect,
  x: number,
  y: number,
  maxDistance = Infinity
): TextPosition | null {
  let best = -1;
  let bestCost = Infinity;
  spans.forEach((span, index) => {
    const dx = Math.max(span.left - x, 0, x - span.right);
    const { top, bottom } = span.isFloating ? span.row : span;
    const dy = Math.max(top - y, 0, y - bottom);
    if (Math.hypot(dx, dy) > maxDistance) return;
    // Ưu tiên cùng dòng hơn là gần theo chiều ngang
    const cost = dy * 4 + dx;
    if (cost < bestCost) {
      best = index;
      bestCost = cost;
    }
  });
  if (best === -1) return null;

  // Tìm nhị phân chữ cái gần con trỏ nhất
  const { node } = spans[best];
  const range = document.createRange();
  range.setStart(node, 0);
  const rightAt = (offset: number): number => {
    if (offset === 0) return spans[best].left;
    range.setEnd(node, offset);
    return range.getBoundingClientRect().right - origin.left;
  };
  let lo = 0;
  let hi = node.data.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((rightAt(mid) + rightAt(mid + 1)) / 2 < x) lo = mid + 1;
    else hi = mid;
  }
  return { index: best, offset: lo };
}

/** Các khung chữ nhật (mỗi dòng 1 khung) phủ đoạn chữ giữa 2 vị trí. */
export function rectsBetween(
  spans: TextSpan[],
  origin: DOMRect,
  a: TextPosition,
  b: TextPosition
): PageRect[] {
  const isForward = a.index < b.index || (a.index === b.index && a.offset <= b.offset);
  const [from, to] = isForward ? [a, b] : [b, a];
  const boxes = new Map<TextLine, Box>();
  const range = document.createRange();
  for (let i = from.index; i <= to.index; i += 1) {
    const { node, row, isFloating } = spans[i];
    const start = i === from.index ? from.offset : 0;
    const end = i === to.index ? to.offset : node.data.length;
    if (start >= end) continue;
    range.setStart(node, start);
    range.setEnd(node, end);
    const box = boxOf(range, origin);
    if (box.right <= box.left) continue;
    // Ký hiệu treo (√, ngoặc lớn...) chỉ nới bề ngang, chiều cao lấy theo chữ
    if (isFloating) Object.assign(box, { top: Infinity, bottom: -Infinity });

    const line = boxes.get(row.line);
    if (!line) {
      boxes.set(row.line, box);
      continue;
    }
    line.left = Math.min(line.left, box.left);
    line.right = Math.max(line.right, box.right);
    line.top = Math.min(line.top, box.top);
    line.bottom = Math.max(line.bottom, box.bottom);
  }
  return [...boxes].map(([{ main }, box]) => {
    const { top, bottom } = box.top < box.bottom ? box : main;
    return { x: box.left, y: top, w: box.right - box.left, h: bottom - top };
  });
}
