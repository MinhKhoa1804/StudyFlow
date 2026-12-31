/** Các hãng AI mà StudyFlow kết nối được. */
export const AI_PROVIDER_IDS = ['gemini', 'claude', 'openai', 'openrouter'] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

export interface AiModelInfo {
  id: string;
  label: string;
  /** Nhóm hiển thị trong danh sách chọn (chỉ OpenRouter dùng: miễn phí / trả phí). */
  group?: string;
}

/** Nội dung gửi cho AI: chữ, hoặc file ảnh / PDF (base64). Mỗi hãng tự đổi sang định dạng riêng. */
export type AiInputPart =
  | { kind: 'text'; text: string }
  | { kind: 'file'; name: string; mimeType: string; base64: string };

export interface AiGenerateRequest {
  apiKey: string;
  /** Tên model cụ thể, hoặc 'auto' để hãng tự chọn model phù hợp nhất. */
  model: string;
  system: string;
  parts: AiInputPart[];
  /** JSON Schema của câu trả lời. */
  schema: Record<string, unknown>;
  timeoutMs: number;
}

export interface AiProvider {
  label: string;
  /** Sắp theo thứ tự nên dùng; phần tử đầu là model khi chọn "Tự động". Ném lỗi nếu khóa sai. */
  listModels(apiKey: string, fresh?: boolean): Promise<AiModelInfo[]>;
  /** Trả về chuỗi JSON theo schema và tên model đã trả lời. */
  generate(request: AiGenerateRequest): Promise<{ text: string; model: string }>;
}

const MODEL_LIST_CACHE_MS = 10 * 60 * 1000;

/** Nhớ danh sách model 10 phút theo từng khóa để không phải hỏi lại máy chủ mỗi lần. */
export function cachedModelList(
  load: (apiKey: string) => Promise<AiModelInfo[]>
): AiProvider['listModels'] {
  const cache = new Map<string, { at: number; models: AiModelInfo[] }>();
  return async (apiKey, fresh = false) => {
    const cached = cache.get(apiKey);
    if (!fresh && cached && Date.now() - cached.at < MODEL_LIST_CACHE_MS) return cached.models;
    const models = await load(apiKey);
    cache.set(apiKey, { at: Date.now(), models });
    return models;
  };
}

export type AiFailure =
  | 'bad-key'
  | 'no-credit'
  | 'rate-limit'
  | 'overloaded'
  | 'timeout'
  | 'network'
  | 'too-large'
  | 'refused'
  | 'empty'
  | 'cut-off';

export class AiError extends Error {
  readonly failure: AiFailure;
  constructor(message: string, failure: AiFailure) {
    super(message);
    this.failure = failure;
  }
}

/** Lỗi đã dịch sang tiếng Việt dễ hiểu, dùng chung cho mọi hãng. */
export function aiError(label: string, failure: AiFailure, code = ''): AiError {
  const messages: Record<AiFailure, string> = {
    'bad-key': `API Key của ${label} chưa đúng hoặc không có quyền truy cập. Hãy kiểm tra lại trong phần Cài đặt.`,
    'no-credit': `Tài khoản ${label} đã hết tiền hoặc hết hạn mức. Bạn nạp thêm, hoặc đổi sang hãng AI khác trong Cài đặt nhé.`,
    'rate-limit': `${label} đang vượt giới hạn lượt gọi. Bạn chờ khoảng 1 phút rồi hỏi lại nhé.`,
    overloaded: `Máy chủ ${label} đang quá tải tạm thời. Bạn chờ vài giây rồi bấm Hỏi AI lại nhé.`,
    timeout: `${label} trả lời quá lâu (có thể máy chủ đang bận). Bạn hỏi lại, hoặc đổi model trong Cài đặt nhé.`,
    network: `Đã thử vài lần nhưng không kết nối được tới ${label}. Bạn hãy kiểm tra lại kết nối Internet nhé.${code ? ` (mã lỗi: ${code})` : ''}`,
    'too-large': `Ảnh / PDF scan quá nặng để gửi cho ${label}. Bạn thử tách file lớn thành file nhỏ hơn, hoặc hỏi riêng từng tài liệu nhé.`,
    refused: `${label} từ chối trả lời câu hỏi này. Bạn thử diễn đạt khác nhé.`,
    empty: `${label} không trả về nội dung. Bạn hãy thử hỏi lại rõ hơn nhé.`,
    'cut-off': `Câu trả lời của ${label} bị cắt giữa chừng vì quá dài. Bạn thử hỏi hẹp hơn nhé.`,
  };
  return new AiError(messages[failure], failure);
}

/** Rớt kết nối thoáng qua (Wi-Fi vừa bật, máy chủ ngắt giữa chừng…) → tự thử lại sau các khoảng nghỉ này. */
const NETWORK_RETRY_DELAYS_MS = [700, 1800];

function networkErrorCode(err: unknown): string {
  const cause = err instanceof Error ? (err.cause as { code?: unknown } | undefined) : undefined;
  return typeof cause?.code === 'string' ? cause.code : '';
}

/**
 * Gọi máy chủ AI bằng fetch và đọc hết phản hồi trong thời gian cho phép.
 * Tự thử lại khi rớt mạng, đổi lỗi mạng / quá giờ thành thông báo dễ hiểu.
 */
export async function aiFetch(
  label: string,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
      const res = await fetch(url, { ...init, signal });
      // Đọc nội dung ngay tại đây để rớt mạng / quá giờ giữa chừng cũng được xử lý như nhau
      const text = await res.text();
      return new Response(text || null, { status: res.status });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') throw aiError(label, 'timeout');
      const delay = NETWORK_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || Date.now() + delay >= deadline) {
        throw aiError(label, 'network', networkErrorCode(err));
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
