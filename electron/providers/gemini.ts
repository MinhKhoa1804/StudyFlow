import {
  AiError,
  aiError,
  aiFetch,
  AiGenerateRequest,
  AiInputPart,
  AiProvider,
  cachedModelList,
} from './types';

const LABEL = 'Gemini';
// STUDYFLOW_GEMINI_BASE chỉ dùng khi kiểm thử với máy chủ giả lập trên máy
const BASE =
  process.env.STUDYFLOW_GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta';
const LIST_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 5;

/** Google luôn trỏ tên này tới bản Flash mới nhất: nhanh, có gói miễn phí, không sợ lỗi thời. */
const MAIN_MODEL = 'gemini-flash-latest';
/**
 * Mức "suy nghĩ" trước khi trả lời. Không đặt thì nhiều model tự dùng mức cao và mất cả phút;
 * hỏi đáp trên đoạn trích có sẵn thì mức thấp là đủ.
 */
const THINKING_LEVEL = 'low';
/** Phần thời gian chờ tối đa cho 1 model trước khi chuyển sang model khác. */
const ATTEMPT_SHARE = 0.28;
const CHOSEN_MODEL_SHARE = 0.65;
const MIN_ATTEMPT_SHARE = 0.1;

const EXCLUDED_MODEL_KEYWORDS = [
  'embedding',
  'imagen',
  'veo',
  'aqa',
  'tts',
  'audio',
  'image',
  'robotics',
  'computer-use',
  'deep-research',
  'nano',
  'live',
  'gemma',
];

/** Xếp hạng khi chọn "Tự động": ưu tiên model đời mới, nhanh và có gói miễn phí. */
function scoreModel(id: string): number {
  const lower = id.toLowerCase();
  if (lower === MAIN_MODEL) return 900;
  // Mạnh nhưng suy nghĩ lâu → chỉ dùng khi người dùng tự chọn, hoặc khi các bản Flash đều bận
  if (lower === 'gemini-helium') return 100;
  const version = parseFloat(/gemini-(\d+(?:\.\d+)?)/.exec(lower)?.[1] ?? '0');
  let score = version * 15;
  if (lower.includes('flash')) score += 300;
  if (lower.includes('lite')) score -= 60;
  if (lower.includes('preview') || lower.includes('exp')) score -= 20;
  return score;
}

const listModels = cachedModelList(async (apiKey) => {
  const res = await aiFetch(
    LABEL,
    `${BASE}/models?pageSize=200`,
    { headers: { 'x-goog-api-key': apiKey } },
    LIST_TIMEOUT_MS
  );
  if (!res.ok) {
    if ([400, 401, 403].includes(res.status)) throw aiError(LABEL, 'bad-key');
    throw new Error(`Không lấy được danh sách model Gemini (mã ${res.status}).`);
  }
  const data = (await res.json()) as {
    models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[];
  };
  return (data.models ?? [])
    .filter(
      (m) =>
        m.supportedGenerationMethods?.includes('generateContent') &&
        m.name?.toLowerCase().includes('gemini') &&
        // Google đã ngừng Gemini 1.x / 2.x
        !/gemini-[12](\.|-)/.test(m.name) &&
        !EXCLUDED_MODEL_KEYWORDS.some((kw) => m.name!.toLowerCase().includes(kw))
    )
    .map((m) => {
      const id = m.name!.replace(/^models\//, '');
      return { id, label: m.displayName?.trim() || id };
    })
    .sort((a, b) => scoreModel(b.id) - scoreModel(a.id));
});

/** Model dự phòng vừa trả lời được (theo khóa): dùng tiếp nửa tiếng rồi quay lại model chính. */
const backupModel = new Map<string, { id: string; until: number }>();
const BACKUP_MODEL_MS = 30 * 60 * 1000;

/** Model đã báo không nhận tham số mức suy nghĩ. */
const modelsWithoutThinkingLevel = new Set<string>();

/** Đổi JSON Schema chuẩn sang kiểu của Gemini (kiểu viết hoa, không có additionalProperties). */
function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { additionalProperties: _ignored, ...rest } = schema;
  const out: Record<string, unknown> = { ...rest };
  if (typeof out.type === 'string') out.type = out.type.toUpperCase();
  if (out.items) out.items = toGeminiSchema(out.items as Record<string, unknown>);
  if (out.properties) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties as Record<string, Record<string, unknown>>).map(
        ([key, value]) => [key, toGeminiSchema(value)]
      )
    );
  }
  return out;
}

function toGeminiPart(part: AiInputPart): Record<string, unknown> {
  return part.kind === 'text'
    ? { text: part.text }
    : { inlineData: { mimeType: part.mimeType, data: part.base64 } };
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    return ((await res.json()) as { error?: { message?: string } }).error?.message ?? '';
  } catch {
    return '';
  }
}

async function generate(request: AiGenerateRequest): Promise<{ text: string; model: string }> {
  const { apiKey, model, timeoutMs } = request;
  const isAuto = model === 'auto';
  // Nội dung có thể nặng vài MB vì chứa file → chỉ tạo 1 lần cho mỗi kiểu rồi dùng lại
  const bodies = new Map<boolean, string>();
  const bodyFor = (withThinkingLevel: boolean): string => {
    let body = bodies.get(withThinkingLevel);
    if (body === undefined) {
      body = JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: request.parts.map(toGeminiPart) }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: toGeminiSchema(request.schema),
          ...(withThinkingLevel ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL } } : {}),
        },
      });
      bodies.set(withThinkingLevel, body);
    }
    return body;
  };

  // Thứ tự thử: model người dùng chọn (hoặc model chính) → bản Lite → các model còn lại
  const backup = backupModel.get(apiKey);
  const firstChoice = isAuto
    ? backup && backup.until > Date.now()
      ? backup.id
      : MAIN_MODEL
    : model;
  const queue: string[] = [firstChoice];

  const deadline = Date.now() + timeoutMs;
  const tried = new Set<string>();
  let hasLoadedList = false;
  let lastStatus = 0;
  let lastDetail = '';
  let lastError: AiError | null = null;

  while (tried.size < MAX_ATTEMPTS) {
    if (queue.length === 0) {
      if (hasLoadedList) break;
      hasLoadedList = true;
      let ids: string[];
      try {
        ids = (await listModels(apiKey)).map((m) => m.id);
      } catch (err) {
        if (lastStatus === 404) throw err;
        break; // báo lỗi của model vừa thử, đúng nguyên nhân hơn
      }
      if (ids.length === 0) {
        throw new Error(
          'API Key này không có model Gemini nào khả dụng. Hãy tạo key mới tại aistudio.google.com.'
        );
      }
      // Bản Flash đang bận thì các bản Flash khác thường cũng bận → thử bản Lite trước
      const lite = ids.find((id) => id.includes('flash-lite'));
      queue.push(...(lite ? [lite] : []), ...ids);
    }
    const candidate = queue.shift();
    if (candidate === undefined) break;
    if (tried.has(candidate)) continue;

    const timeLeft = deadline - Date.now();
    if (tried.size > 0 && timeLeft < timeoutMs * MIN_ATTEMPT_SHARE) break;
    const share = !isAuto && candidate === model ? CHOSEN_MODEL_SHARE : ATTEMPT_SHARE;
    tried.add(candidate);

    const withThinkingLevel = !modelsWithoutThinkingLevel.has(candidate);
    let res: Response;
    try {
      res = await aiFetch(
        LABEL,
        `${BASE}/models/${encodeURIComponent(candidate)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: bodyFor(withThinkingLevel),
        },
        Math.min(timeLeft, timeoutMs * share)
      );
      if (res.ok) {
        const text = await readAnswer(res);
        if (isAuto && candidate !== MAIN_MODEL && candidate !== firstChoice) {
          backupModel.set(apiKey, { id: candidate, until: Date.now() + BACKUP_MODEL_MS });
        }
        return { text, model: candidate };
      }
    } catch (err) {
      // Model này quá chậm (hoặc trả về rỗng khi tự chọn) → thử model kế tiếp
      const canTryAnother =
        err instanceof AiError &&
        (err.failure === 'timeout' || (err.failure === 'empty' && isAuto));
      if (!canTryAnother) throw err;
      lastError = err;
      continue;
    }

    lastError = null;
    lastStatus = res.status;
    lastDetail = await readErrorDetail(res);
    const detail = lastDetail.toLowerCase();
    if (res.status === 401 || res.status === 403 || detail.includes('api key')) {
      throw aiError(LABEL, 'bad-key');
    }
    if (res.status === 413 || detail.includes('payload size') || detail.includes('too large')) {
      throw aiError(LABEL, 'too-large');
    }
    if (res.status === 400 && withThinkingLevel && detail.includes('thinking')) {
      // Model không nhận mức suy nghĩ này → hỏi lại chính nó, bỏ tham số đó
      modelsWithoutThinkingLevel.add(candidate);
      tried.delete(candidate);
      queue.unshift(candidate);
      continue;
    }
    // 404: model bị gỡ · 429: hết lượt riêng của model · 5xx: quá tải ·
    // 400 khi tự chọn: model mới chưa nhận kiểu yêu cầu này → thử model kế tiếp
    const canTryAnother =
      [404, 429, 500, 503].includes(res.status) || (res.status === 400 && isAuto);
    if (!canTryAnother) break;
  }

  if (lastError) throw lastError;
  if (lastStatus === 429) throw aiError(LABEL, 'rate-limit');
  if (lastStatus === 500 || lastStatus === 503) throw aiError(LABEL, 'overloaded');
  throw new Error(`Lỗi từ máy chủ Gemini (mã ${lastStatus})${lastDetail ? `: ${lastDetail}` : '.'}`);
}

async function readAnswer(res: Response): Promise<string> {
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    promptFeedback?: { blockReason?: string };
  };
  if (data.promptFeedback?.blockReason) throw aiError(LABEL, 'refused');
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) throw aiError(LABEL, 'empty');
  return text;
}

export const geminiProvider: AiProvider = { label: LABEL, listModels, generate };
