import fs from 'fs';
import { PDFDocument } from 'pdf-lib';
import { AI_PROVIDERS } from './providers';
import type { AiInputPart, AiModelInfo, AiProviderId } from './providers/types';

export interface SearchableChunk {
  documentName: string;
  pageNumber: number;
  content: string;
}

/** Tài liệu không có chữ (ảnh, PDF scan) → gửi nguyên file cho AI tự đọc. */
export interface VisualDocument {
  name: string;
  ext: string;
  filePath: string;
  pageCount: number;
  /**
   * PDF có chữ nhưng lẫn vài trang scan: chỉ gửi các trang này (số trang gốc, đếm từ 1).
   * Bỏ trống = gửi nguyên file.
   */
  scanPages?: number[];
}

export interface AiCitationResult {
  fileName: string;
  page: number;
  quote?: string;
}

export interface AiAnswerResult {
  foundInDocuments: boolean;
  fromDocuments: string;
  citations: AiCitationResult[];
  aiExplanation: string;
  /** Hãng, model đã trả lời và thời gian chờ, ví dụ "Gemini · gemini-flash-latest · 8 giây". */
  modelLabel?: string;
}

/** Một lượt hỏi đáp trước đó, giúp AI hiểu câu hỏi nối tiếp ("giải thích ý 2 kỹ hơn"). */
export interface PreviousTurn {
  question: string;
  answer: AiAnswerResult;
}

const REQUEST_TIMEOUT_MS = 90_000;
/** Đọc ảnh / PDF scan lâu hơn nên cho chờ lâu hơn. */
const REQUEST_TIMEOUT_WITH_FILES_MS = 180_000;

/**
 * Gemini chỉ nhận tối đa ~20 MB cho cả yêu cầu (các hãng khác nhận nhiều hơn), mà file gửi kèm phải mã hóa
 * base64 (phình thêm 1/3). 12 MB file gốc ≈ 16 MB sau mã hóa → còn chỗ cho chữ.
 */
export const MAX_INLINE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_INLINE_FILES = 20;
/** Số trang scan tối đa tách ra từ 1 file PDF có chữ cho mỗi lần hỏi. */
const MAX_SCAN_PAGES_PER_PDF = 60;

const INLINE_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

const STOPWORDS = new Set([
  'la', 'cua', 'va', 'trong', 'cho', 'toi', 'ban', 'nay', 'do', 'cac', 'nhung',
  'mot', 'hai', 'ba', 'khong', 'co', 'duoc', 'khi', 'nao', 'sao', 'gi', 'the',
  've', 'voi', 'tai', 'lieu', 'giai', 'thich', 'tom', 'tat', 'hoi', 'em', 'minh',
  'nhu', 'hay', 'thi', 'ma', 'de', 'nhe', 'a', 'oi', 'cai', 'nhieu', 'it',
  'is', 'are', 'the', 'and', 'for', 'with', 'that', 'this', 'what', 'how',
]);

function foldVietnamese(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(foldVietnamese(token)));
}

/** Đếm số lần xuất hiện của "word" như một từ nguyên vẹn (không khớp nửa chữ). */
function countWholeWord(haystack: string, word: string): number {
  if (!word) return 0;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'gu');
  return (haystack.match(re) ?? []).length;
}

export function searchRelevantChunks(
  question: string,
  allChunks: SearchableChunk[],
  maxChunks = 6
): SearchableChunk[] {
  if (allChunks.length === 0) return [];

  // Tài liệu ngắn → gửi hết cho AI đọc, chính xác nhất
  const totalChars = allChunks.reduce((sum, item) => sum + item.content.length, 0);
  if (allChunks.length <= maxChunks && totalChars <= 14000) {
    return allChunks;
  }

  const rawTokens = [...new Set(tokenize(question))];
  const foldedTokens = rawTokens.map(foldVietnamese);
  const foldedQuestion = foldVietnamese(question.trim());

  // Cụm 2 từ liền nhau ("dao ham", "tich phan") giúp xếp hạng tốt hơn
  const bigrams: string[] = [];
  for (let i = 0; i < foldedTokens.length - 1; i += 1) {
    bigrams.push(`${foldedTokens[i]} ${foldedTokens[i + 1]}`);
  }

  const scored = allChunks.map((chunk, index) => {
    const rawContent = chunk.content.toLowerCase();
    const foldedContent = foldVietnamese(chunk.content).replace(/\s+/g, ' ');
    let score = 0;

    if (foldedQuestion.length >= 6 && foldedContent.includes(foldedQuestion)) {
      score += 10;
    }

    for (let i = 0; i < rawTokens.length; i += 1) {
      const exact = countWholeWord(rawContent, rawTokens[i]);
      if (exact > 0) {
        score += 3 + Math.min(exact - 1, 4) * 0.5;
      } else {
        const folded = countWholeWord(foldedContent, foldedTokens[i]);
        if (folded > 0) score += 1.5 + Math.min(folded - 1, 4) * 0.25;
      }
    }

    for (const bigram of bigrams) {
      if (foldedContent.includes(bigram)) score += 2.5;
    }

    return { chunk, score, index };
  });

  const matched = scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, maxChunks)
    .map((entry) => entry.chunk);

  if (matched.length > 0) {
    return matched;
  }

  return allChunks.slice(0, maxChunks);
}

interface PreparedAttachments {
  parts: AiInputPart[];
  included: string[];
  skipped: { name: string; reason: string }[];
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** [3,4,5,9] → "3–5, 9" cho dễ đọc. */
function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  let start = pages[0];
  let prev = pages[0];
  for (let i = 1; i <= pages.length; i += 1) {
    const current = pages[i];
    if (current === prev + 1) {
      prev = current;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = current;
    prev = current;
  }
  return parts.join(', ');
}

/** Các file PDF nhỏ đã tách trang gần đây (tránh tách lại mỗi lần hỏi). */
const scanSubsetCache = new Map<string, Buffer>();
const SCAN_SUBSET_CACHE_LIMIT = 4;

/** Tạo 1 file PDF mới chỉ gồm các trang được chọn (giữ nguyên ảnh scan, không vẽ lại). */
async function buildPdfSubset(filePath: string, pages: number[]): Promise<Buffer> {
  const mtime = fs.statSync(filePath).mtimeMs;
  const key = `${filePath}|${mtime}|${pages.join(',')}`;
  const cached = scanSubsetCache.get(key);
  if (cached) return cached;

  const source = await PDFDocument.load(fs.readFileSync(filePath), {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const output = await PDFDocument.create();
  const copied = await output.copyPages(
    source,
    pages.map((page) => page - 1).filter((index) => index < source.getPageCount())
  );
  copied.forEach((page) => output.addPage(page));
  const bytes = Buffer.from(await output.save({ useObjectStreams: true }));

  scanSubsetCache.set(key, bytes);
  while (scanSubsetCache.size > SCAN_SUBSET_CACHE_LIMIT) {
    scanSubsetCache.delete(scanSubsetCache.keys().next().value as string);
  }
  return bytes;
}

interface AttachmentCandidate {
  /** Tên hiện cho người dùng khi file bị bỏ qua. */
  name: string;
  fileName: string;
  mimeType: string;
  size: number;
  label: string;
  /** Đọc nội dung file chỉ khi chắc chắn gửi đi (tránh tốn bộ nhớ). */
  load: () => Buffer;
}

/**
 * Chọn ảnh / PDF scan / các trang scan để gửi kèm: ưu tiên phần nhỏ trước cho tới khi
 * chạm giới hạn dung lượng, phần lớn nhất bị bỏ qua (và báo lại cho người dùng).
 */
async function prepareVisualAttachments(docs: VisualDocument[]): Promise<PreparedAttachments> {
  const result: PreparedAttachments = { parts: [], included: [], skipped: [] };

  const candidates: AttachmentCandidate[] = [];
  for (const doc of docs) {
    const mimeType = INLINE_MIME_MAP[doc.ext.toLowerCase()];
    if (!mimeType) continue;

    // PDF có chữ lẫn vài trang scan → tách riêng các trang scan
    if (mimeType === 'application/pdf' && doc.scanPages && doc.scanPages.length > 0) {
      const pages = doc.scanPages.slice(0, MAX_SCAN_PAGES_PER_PDF);
      const extra = doc.scanPages.slice(MAX_SCAN_PAGES_PER_PDF);
      if (extra.length > 0) {
        result.skipped.push({
          name: `${doc.name} (trang ${formatPageList(extra)})`,
          reason: `quá ${MAX_SCAN_PAGES_PER_PDF} trang scan mỗi file`,
        });
      }
      let subset: Buffer;
      try {
        subset = await buildPdfSubset(doc.filePath, pages);
      } catch {
        result.skipped.push({
          name: `${doc.name} (các trang scan ${formatPageList(pages)})`,
          reason: 'không tách được các trang scan',
        });
        continue;
      }
      const mapping = pages.map((page, i) => `${i + 1}→${page}`).join(', ');
      candidates.push({
        name: `${doc.name} (các trang scan ${formatPageList(pages)})`,
        fileName: doc.name,
        mimeType,
        size: subset.length,
        label: `[Các trang scan (không có chữ để trích) tách ra từ PDF | File: ${doc.name} | File đính kèm sau đây chỉ gồm ${pages.length} trang của file gốc. Thứ tự trang đính kèm → SỐ TRANG GỐC: ${mapping}. Khi trích dẫn, "page" BẮT BUỘC là số trang gốc.]`,
        load: () => subset,
      });
      continue;
    }

    let size: number;
    try {
      size = fs.statSync(doc.filePath).size;
    } catch {
      result.skipped.push({ name: doc.name, reason: 'không tìm thấy file trên máy' });
      continue;
    }
    candidates.push({
      name: doc.name,
      fileName: doc.name,
      mimeType,
      size,
      label:
        mimeType === 'application/pdf'
          ? `[Tài liệu PDF scan | File: ${doc.name} | ${doc.pageCount} trang — "page" là số thứ tự trang trong file, trang đầu là 1]`
          : `[Tài liệu dạng ảnh | File: ${doc.name} | page luôn là 1]`,
      load: () => fs.readFileSync(doc.filePath),
    });
  }

  candidates.sort((a, b) => a.size - b.size);

  let usedBytes = 0;
  for (const item of candidates) {
    if (result.included.length >= MAX_INLINE_FILES) {
      result.skipped.push({ name: item.name, reason: `quá ${MAX_INLINE_FILES} file mỗi lần hỏi` });
      continue;
    }
    if (usedBytes + item.size > MAX_INLINE_FILE_BYTES) {
      result.skipped.push({ name: item.name, reason: `nặng ${formatMegabytes(item.size)}` });
      continue;
    }
    let base64: string;
    try {
      base64 = item.load().toString('base64');
    } catch {
      result.skipped.push({ name: item.name, reason: 'không đọc được file' });
      continue;
    }
    usedBytes += item.size;
    result.parts.push({ kind: 'text', text: item.label });
    result.parts.push({ kind: 'file', name: item.fileName, mimeType: item.mimeType, base64 });
    result.included.push(item.name);
  }

  return result;
}

function buildSkippedNote(skipped: PreparedAttachments['skipped']): string {
  if (skipped.length === 0) return '';
  const list = skipped.map((s) => `**${s.name}** (${s.reason})`).join(', ');
  return `> Lưu ý: Mỗi lần hỏi, StudyFlow chỉ gửi được khoảng ${formatMegabytes(
    MAX_INLINE_FILE_BYTES
  ).replace(',0', '')} ảnh / trang scan (tối đa ${MAX_SCAN_PAGES_PER_PDF} trang scan mỗi file PDF) cho AI đọc, nên lần này AI **chưa đọc**: ${list}. Nếu cần, bạn có thể tách file lớn thành file nhỏ hơn.`;
}

/** Dạng câu trả lời bắt buộc, dùng chung cho mọi hãng AI. */
const ANSWER_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    foundInDocuments: { type: 'boolean' },
    fromDocuments: { type: 'string' },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          fileName: { type: 'string' },
          page: { type: 'integer' },
          quote: { type: 'string' },
        },
        required: ['fileName', 'page', 'quote'],
        additionalProperties: false,
      },
    },
    aiExplanation: { type: 'string' },
  },
  required: ['foundInDocuments', 'fromDocuments', 'citations', 'aiExplanation'],
  additionalProperties: false,
};

/** Kiểm tra khóa và lấy danh sách model mới nhất từ chính hãng AI đó. */
export async function checkAiKey(
  providerId: AiProviderId,
  apiKey: string
): Promise<{ ok: boolean; message: string; models: AiModelInfo[] }> {
  const provider = AI_PROVIDERS[providerId];
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, message: `Bạn chưa nhập API Key của ${provider.label}.`, models: [] };
  }
  try {
    const models = await provider.listModels(key, true);
    return models.length > 0
      ? { ok: true, message: `Key hoạt động tốt! Có ${models.length} model dùng được.`, models }
      : { ok: false, message: 'Key đúng nhưng không có model nào dùng được.', models };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error && err.message ? err.message : 'Không kiểm tra được key.',
      models: [],
    };
  }
}

/** Vài model miễn phí vẫn bọc JSON trong ```json ... ``` dù đã yêu cầu JSON thuần. */
function stripCodeFence(text: string): string {
  return /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text)?.[1] ?? text;
}

function buildHistoryText(history: PreviousTurn[]): string {
  if (history.length === 0) return '';
  const lines = history.map((turn, idx) => {
    const answerParts = [turn.answer.fromDocuments, turn.answer.aiExplanation]
      .filter(Boolean)
      .join('\n')
      .slice(0, 900);
    return `(${idx + 1}) Sinh viên hỏi: ${turn.question}\nTrợ lý đã trả lời (tóm lược): ${answerParts}`;
  });
  return `Lịch sử hỏi đáp gần đây (chỉ để hiểu ngữ cảnh câu hỏi nối tiếp, KHÔNG phải tài liệu):\n${lines.join('\n\n')}\n\n`;
}

export async function askAiWithDocuments(params: {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  subjectName: string;
  /** Có giá trị khi hỏi trong phiên riêng của 1 tài liệu. */
  focusDocumentName?: string;
  question: string;
  hasAnyDocuments: boolean;
  relevantChunks: SearchableChunk[];
  /** Ảnh và PDF scan của môn học: gửi nguyên file kèm câu hỏi. */
  visualDocuments?: VisualDocument[];
  history?: PreviousTurn[];
}): Promise<AiAnswerResult> {
  const provider = AI_PROVIDERS[params.provider];
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error(
      `Bạn chưa nhập API Key của ${provider.label}. Hãy bấm nút "Cài đặt" ở góc trên để thêm khóa API.`
    );
  }

  const cleanQuestion = params.question.trim();
  if (!cleanQuestion) {
    throw new Error('Bạn hãy nhập câu hỏi trước khi gửi.');
  }

  const attachments = await prepareVisualAttachments(params.visualDocuments ?? []);
  const hasAttachments = attachments.included.length > 0;

  const contextText =
    params.relevantChunks.length > 0
      ? params.relevantChunks
          .map(
            (chunk, index) =>
              `[Đoạn ${index + 1} | File: ${chunk.documentName} | Trang: ${chunk.pageNumber}]\n${chunk.content.slice(0, 2400)}`
          )
          .join('\n\n---\n\n')
      : hasAttachments
        ? 'KHÔNG CÓ ĐOẠN CHỮ NÀO — hãy đọc các file ảnh / PDF scan đính kèm bên dưới.'
        : 'KHÔNG CÓ ĐOẠN TÀI LIỆU NÀO CÓ CHỮ (có thể tài liệu là ảnh hoặc PDF scan).';

  const systemInstruction = [
    `Bạn là trợ lý học tập cho sinh viên đang học môn "${params.subjectName}".`,
    ...(params.focusDocumentName
      ? [
          `Sinh viên đang hỏi riêng về tài liệu "${params.focusDocumentName}". "Tài liệu này" trong câu hỏi nghĩa là file đó.`,
        ]
      : []),
    'Nhiệm vụ: trả lời câu hỏi dựa trên các đoạn trích tài liệu được cung cấp và chia rõ thành 2 phần:',
    '1) "fromDocuments": CHỈ được tổng hợp từ thông tin thực sự có mặt trong các đoạn trích tài liệu hoặc các file ảnh / PDF scan đính kèm. Ghi rõ tên file và số trang khi trích dẫn. Nếu không có tài liệu hoặc thông tin không hề xuất hiện trong tài liệu, bắt buộc đặt foundInDocuments = false và viết rõ: "Không tìm thấy thông tin này trong tài liệu đã tải lên của môn học." Tuyệt đối KHÔNG bịa nguồn hoặc gán kiến thức ngoài vào phần này.',
    '2) "citations": liệt kê các nguồn đã dùng, "fileName" phải ghi CHÍNH XÁC tên file như trong đoạn trích hoặc trong nhãn [File: ...] đứng ngay trước file đính kèm, "page" là số trang của đoạn trích đó (với ảnh luôn là 1, với PDF scan làm theo hướng dẫn trong nhãn đứng trước file — nếu nhãn có bảng "thứ tự trang đính kèm → số trang gốc" thì phải ghi số trang gốc).',
    '3) "aiExplanation": Giải thích thêm bằng tiếng Việt dễ hiểu, thân thiện cho sinh viên (ví dụ minh họa, trực giác, lưu ý ôn tập). Có thể dùng Markdown (gạch đầu dòng, **in đậm**).',
    'File ảnh / PDF scan đính kèm là tài liệu của môn học: hãy tự đọc chữ, công thức, bảng và hình vẽ trong đó (kể cả chữ viết tay) như đọc tài liệu chữ.',
    'Luôn trả về đúng JSON theo schema yêu cầu.',
  ].join('\n');

  const skippedForPrompt =
    attachments.skipped.length > 0
      ? `\n\nCác file ảnh / PDF scan sau KHÔNG được gửi kèm lần này (quá lớn hoặc lỗi), bạn không biết nội dung của chúng: ${attachments.skipped
          .map((s) => s.name)
          .join(', ')}.`
      : '';
  const attachmentIntro = hasAttachments
    ? `\n\nNgoài ra có ${attachments.included.length} file ảnh / PDF scan của môn được đính kèm ngay sau đây, mỗi file có nhãn tên file đứng trước.`
    : '';

  const historyText = buildHistoryText(params.history ?? []);
  const userPrompt = params.hasAnyDocuments
    ? `${historyText}Các đoạn trích tìm được trong tài liệu của môn "${params.subjectName}":\n\n${contextText}${skippedForPrompt}\n\nCâu hỏi hiện tại của sinh viên: ${cleanQuestion}${attachmentIntro}`
    : `${historyText}Môn "${params.subjectName}" hiện chưa có tài liệu nào được tải lên.\n\nCâu hỏi hiện tại của sinh viên: ${cleanQuestion}`;

  const skippedNote = buildSkippedNote(attachments.skipped);
  const askedAt = Date.now();
  const { text: rawText, model } = await provider.generate({
    apiKey,
    model: params.model.trim() || 'auto',
    system: systemInstruction,
    parts: [{ kind: 'text', text: userPrompt }, ...attachments.parts],
    schema: ANSWER_SCHEMA,
    timeoutMs: hasAttachments ? REQUEST_TIMEOUT_WITH_FILES_MS : REQUEST_TIMEOUT_MS,
  });
  const seconds = Math.max(1, Math.round((Date.now() - askedAt) / 1000));
  const modelLabel = `${provider.label} · ${model} · ${seconds} giây`;

  const withSkippedNote = (text: string): string =>
    skippedNote ? (text ? `${text}\n\n${skippedNote}` : skippedNote) : text;

  try {
    const parsed = JSON.parse(stripCodeFence(rawText)) as AiAnswerResult;
    const foundInDocuments =
      params.hasAnyDocuments && Boolean(parsed.foundInDocuments);

    const citations = (Array.isArray(parsed.citations) ? parsed.citations : [])
      .filter((c) => c && typeof c.fileName === 'string')
      .map((c) => ({
        fileName: c.fileName,
        page: Math.max(1, Math.round(Number(c.page) || 1)),
        quote: c.quote || undefined,
      }));

    return {
      foundInDocuments,
      fromDocuments: foundInDocuments
        ? parsed.fromDocuments
        : params.hasAnyDocuments
          ? parsed.fromDocuments ||
            'Không tìm thấy thông tin này trong tài liệu đã tải lên của môn học.'
          : 'Môn học này chưa có tài liệu nào được tải lên.',
      citations: foundInDocuments ? citations : [],
      aiExplanation: withSkippedNote(parsed.aiExplanation || ''),
      modelLabel,
    };
  } catch {
    return {
      foundInDocuments: false,
      fromDocuments: 'Không thể tách định dạng trích dẫn tự động từ phản hồi.',
      citations: [],
      aiExplanation: withSkippedNote(rawText),
      modelLabel,
    };
  }
}
