/**
 * Xếp các mẩu chữ rời rạc của 1 trang PDF thành từng dòng, để tô màu / gạch chân liền một nét.
 *
 * Chữ thường chỉ cần so chiều cao. Nhưng công thức Toán đặt √, ngoặc lớn, tử số, mẫu số, cận trên /
 * dưới... lệch hẳn khỏi dòng chữ, nên làm 2 bước:
 *   1. joinRow: gom các mẩu chữ ngang hàng thành "hàng" (1 dòng chữ, 1 tử số, 1 mẫu số...).
 *   2. linkFormula: nối các hàng của cùng 1 công thức vào chung 1 "dòng".
 * Các ngưỡng so sánh đều tính theo chiều cao chữ nên không phụ thuộc mức phóng to.
 */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TextPiece extends Box {
  /** Ký hiệu treo (xem FLOATING_SYMBOL): không dùng để tính chiều cao của dòng. */
  isFloating: boolean;
}

/** top/bottom lấy theo chữ cỡ thường, không tính số mũ. isFloating: hàng mới chỉ có ký hiệu treo. */
export interface TextRow extends TextPiece {
  line: TextLine;
}

export interface TextLine {
  /** Hàng chữ chính, phân biệt với tử số, mẫu số, cận... của dòng. */
  main: TextRow;
  right: number;
}

/**
 * √, ngoặc, ∑, ∫, mũi tên vectơ...: LaTeX ghi vị trí của chúng cao hơn dòng chữ tới 1–2 dòng dù nhìn
 * vẫn ngang hàng.
 */
const FLOATING_SYMBOL =
  /^(?:[\s\p{Ps}\p{Pe}\p{Co}|∣∥‖√∛∜∏∐∑∫-∳⋀-⋃⨀-⨆]+|[\s−-]*[→←↔]\s*)$/u;
/** Các khúc ghép thành 1 dấu ngoặc cao nhiều dòng (hệ phương trình, ma trận). */
const BRACKET_PART = /^[\s\uF8E5-\uF8FE⎛-⎳]+$/;
/** Một công thức xếp chồng thường không quá chừng này hàng. */
const MAX_FORMULA_ROWS = 30;
/** Tử số, mẫu số... rộng hơn mức này thì thường là chữ trong ô bảng. */
const MAX_PART_WIDTH = 15;

export const isBracketPart = (text: string): boolean => BRACKET_PART.test(text);
/** Font đều nét (monospace) là code: dấu { } ở đó nằm đúng dòng của nó, không phải ký hiệu treo. */
export const isFloatingSymbol = (text: string, fontFamily: string): boolean =>
  fontFamily !== 'monospace' && FLOATING_SYMBOL.test(text);

const heightOf = (a: Box): number => a.bottom - a.top;
const minHeight = (a: Box, b: Box): number => Math.min(heightOf(a), heightOf(b));
const centerX = (a: Box): number => (a.left + a.right) / 2;
const centerY = (a: Box): number => (a.top + a.bottom) / 2;
/** Phần chồng nhau theo chiều dọc; số âm là khoảng cách. */
const overlapY = (a: Box, b: Box): number =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
const isLevel = (a: Box, b: Box): boolean => overlapY(a, b) > minHeight(a, b) * 0.5;
const isSmall = (a: Box, main: Box): boolean => heightOf(a) < heightOf(main) * 0.85;
const isNarrow = (a: Box, main: Box): boolean => a.right - a.left < heightOf(main) * MAX_PART_WIDTH;
const hangsOver = (symbol: Box, text: Box): boolean =>
  symbol.top < text.top && overlapY(symbol, text) > -minHeight(symbol, text) * 0.8;

/** Trả về hàng của từng mẩu chữ (theo đúng thứ tự đưa vào). */
export function groupTextRows(pieces: TextPiece[]): TextRow[] {
  const rows: TextRow[] = [];
  const rowOfPiece = pieces.map((piece, i) => {
    const last = rows.at(-1);
    if (last && joinRow(last, piece, pieces[i + 1])) return last;
    const { left, right, top, bottom, isFloating } = piece;
    const row = { left, right, top, bottom, isFloating } as TextRow;
    rows.push(row);
    return row;
  });
  rows.forEach((row) => {
    row.line = { main: row, right: row.right };
  });
  rows.forEach((_, i) => linkFormula(rows, i));
  return rowOfPiece;
}

function joinRow(row: TextRow, piece: TextPiece, next: TextPiece | undefined): boolean {
  const height = minHeight(row, piece);
  const gap = piece.left - row.right;
  // Lùi về bên trái quá xa là đã xuống dòng (lùi ít thì có thể là mẫu số của phân số nhỏ)
  if (gap > height * 1.5 || gap < -height * 12 || piece.left < row.left - height) return false;

  const overlap = overlapY(row, piece);
  let fits = overlap > height * 0.5;
  let isNewHeight = false;
  if (row.isFloating) {
    // Chữ nằm sát bên phải ký hiệu, hoặc ngay dưới mũi tên vectơ
    const isBeside = gap > -height * 0.15 && gap < height * 0.5;
    fits ||= hangsOver(row, piece) && (isBeside || (gap < 0 && overlap > height * 0.2));
    isNewHeight = true;
  } else if (piece.isFloating) {
    const isOfNextRow = next !== undefined && !next.isFloating && isLevel(piece, next);
    fits ||=
      hangsOver(piece, row) && gap > -height * 0.5 && gap < height * 0.8 && !isOfNextRow;
  } else if (isSmall(piece, row)) {
    fits ||= overlap > 0 && gap > -height * 3 && gap < height * 0.5; // số mũ, chỉ số dưới
  } else {
    // Trang scan hay bị nghiêng → đi theo chữ gần nhất, trừ số mũ chỉ hơi nhỏ hơn chữ thường
    isNewHeight = overlap > height * 0.8;
  }
  if (!fits) return false;

  if (isNewHeight) {
    row.top = piece.top;
    row.bottom = piece.bottom;
    row.isFloating &&= piece.isFloating;
  }
  row.left = Math.min(row.left, piece.left);
  row.right = Math.max(row.right, piece.right);
  return true;
}

function linkFormula(rows: TextRow[], i: number): void {
  const row = rows[i];
  const link = (from: number, main: TextRow) => {
    const linked = new Set(rows.slice(from, i + 1).map((r) => r.line));
    const line = { main, right: Math.max(...[...linked].map((l) => l.right)) };
    for (let k = i; k >= 0 && k >= from - MAX_FORMULA_ROWS * 2; k -= 1) {
      if (linked.has(rows[k].line)) rows[k].line = line;
    }
  };

  // Dòng chữ chạy tiếp sau phần xếp chồng:  x = [tử / mẫu] = ...,  lim [x → 0] f(x)
  const first = Math.max(0, i - MAX_FORMULA_ROWS);
  let before = i - 1;
  const isSameLevel = (r: TextRow) => isLevel(r, row) || (r.isFloating && hangsOver(r, row));
  while (before >= first && !isSameLevel(rows[before])) before -= 1;
  if (before >= first && before < i - 1 && isFilledBy(rows.slice(before + 1, i), rows[before], row)) {
    link(before, row);
    return;
  }

  if (i === 0) return;
  const prev = rows[i - 1];
  if (i >= 2) {
    const prev2 = rows[i - 2];
    // Dòng kết thúc bằng phân số:  x = [tử / mẫu]
    const gapBefore = Math.min(prev.left, row.left) - prev2.line.right;
    if (isFractionBeside(prev2.line.main, prev, row, gapBefore)) {
      link(i - 2, prev2.line.main);
      return;
    }
    // Dòng mở đầu bằng phân số:  [tử / mẫu] = x
    const gapAfter = row.left - Math.max(prev2.right, prev.right);
    if (isFractionBeside(row, prev2, prev, gapAfter)) {
      link(i - 2, row);
      return;
    }
  }
  if (isScriptAfter(prev, row)) link(i - 1, prev.line.main);
}

/** Các hàng ở giữa có lấp đúng khoảng trống giữa 2 khúc của cùng 1 dòng chữ không? */
function isFilledBy(between: TextRow[], before: TextRow, after: TextRow): boolean {
  const height = minHeight(before, after);
  const left = Math.min(...between.map((r) => r.left));
  const right = Math.max(...between.map((r) => r.right));
  return (
    left - before.right < height * 1.5 &&
    after.left - right < height * 1.5 &&
    !between.some((r, k) => k > 0 && isSystem(between[k - 1], r)) &&
    between.every(
      (r) =>
        isNarrow(r, before) &&
        r.right < after.left + height * 0.5 &&
        // Cận của lim, max... nằm ngay dưới chữ nên được lùi vào trong, miễn là cỡ chữ nhỏ
        (r.left > before.right - height * 0.3 ||
          (isSmall(r, before) && r.left > before.left - height)) &&
        overlapY(r, before) > -height * 2
    )
  );
}

/** Hệ phương trình: các hàng thẳng lề trái, dài ngắn khác nhau → mỗi hàng đánh dấu riêng. */
function isSystem(a: TextRow, b: TextRow): boolean {
  const height = minHeight(a, b);
  return (
    !isLevel(a, b) &&
    Math.abs(a.left - b.left) < height * 0.1 &&
    Math.abs(a.right - b.right) > height * 0.3
  );
}

/** top và bottom xếp chồng, canh giữa nhau và nằm sát bên dòng chữ main. */
function isFractionBeside(main: TextRow, top: TextRow, bottom: TextRow, gap: number): boolean {
  const height = heightOf(main);
  const isCentered =
    Math.abs(centerX(top) - centerX(bottom)) < height * 0.75 && !isSystem(top, bottom);
  return (
    gap > -height * 0.5 &&
    gap < height * 1.5 &&
    centerY(top) < centerY(main) - height * 0.25 &&
    centerY(bottom) > centerY(main) + height * 0.25 &&
    [top, bottom].every((r) => isNarrow(r, main) && overlapY(r, main) > -height * 0.5) &&
    (isCentered || (isSmall(top, main) && isSmall(bottom, main)))
  );
}

/** Ngoặc lớn, số mũ sau ngoặc lớn hoặc cận tích phân ở cuối dòng. */
function isScriptAfter(prev: TextRow, row: TextRow): boolean {
  const { main, right } = prev.line;
  const height = heightOf(main);
  const gap = row.left - right;
  const isNextTo = gap > -height * 0.15 && gap < height * 0.6;
  const isUnderScript =
    prev !== main && isSmall(prev, main) && Math.abs(row.left - prev.left) < height * 0.5;
  const maxDistance = row.top < main.top ? height * 1.2 : height * 0.5;
  return (
    (row.isFloating || isSmall(row, main)) &&
    isNarrow(row, main) &&
    overlapY(row, main) > -maxDistance &&
    (isNextTo || isUnderScript)
  );
}
