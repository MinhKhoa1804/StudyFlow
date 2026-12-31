/**
 * Tìm chữ dưới con trỏ trong lớp chữ ẩn của PDF.js để tô màu / gạch chân bám đúng dòng chữ.
 * Không dùng cách bôi đen của trình duyệt vì kéo ra chỗ trống nó sẽ chọn nhầm cả trang.
 */
export interface TextSpan {
  node: Text;
  left: number;
  top: number;
  right: number;
  bottom: number;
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
  const spans: TextSpan[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.data.trim() || !node.parentElement) continue;
    const r = node.parentElement.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    spans.push({
      node,
      left: r.left - origin.left,
      top: r.top - origin.top,
      right: r.right - origin.left,
      bottom: r.bottom - origin.top,
    });
  }
  return spans;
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
    const dy = Math.max(span.top - y, 0, y - span.bottom);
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
  const lines: PageRect[] = [];
  const range = document.createRange();
  for (let i = from.index; i <= to.index; i += 1) {
    const { node } = spans[i];
    const start = i === from.index ? from.offset : 0;
    const end = i === to.index ? to.offset : node.data.length;
    if (start >= end) continue;
    range.setStart(node, start);
    range.setEnd(node, end);
    const r = range.getBoundingClientRect();
    if (r.width <= 0) continue;
    const rect = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };

    const last = lines.at(-1);
    if (last) {
      const overlap = Math.min(last.y + last.h, rect.y + rect.h) - Math.max(last.y, rect.y);
      const gap = rect.x - (last.x + last.w);
      const height = Math.min(last.h, rect.h);
      if (overlap > height * 0.5 && gap < height * 1.5 && rect.x >= last.x - height) {
        const right = Math.max(last.x + last.w, rect.x + rect.w);
        const bottom = Math.max(last.y + last.h, rect.y + rect.h);
        last.x = Math.min(last.x, rect.x);
        last.y = Math.min(last.y, rect.y);
        last.w = right - last.x;
        last.h = bottom - last.y;
        continue;
      }
    }
    lines.push(rect);
  }
  return lines;
}
