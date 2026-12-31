import {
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
const LIST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;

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

/**
 * Xếp hạng khi chọn "Tự động": ưu tiên model đời mới, nhanh và có gói miễn phí.
 * "gemini-flash-latest" luôn được Google trỏ tới bản Flash mới nhất nên không sợ lỗi thời.
 */
function scoreModel(id: string): number {
  const lower = id.toLowerCase();
  if (lower === 'gemini-helium') return 1000;
  if (lower === 'gemini-flash-latest') return 900;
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

/** Model đã trả lời thành công gần nhất (theo khóa), dùng ngay lần sau cho nhanh. */
const lastWorkingModel = new Map<string, string>();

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
  const { apiKey, model } = request;
  // Tạo nội dung 1 lần (có thể nặng vài MB vì chứa file) rồi dùng lại cho mọi model
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: request.system }] },
    contents: [{ role: 'user', parts: request.parts.map(toGeminiPart) }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: toGeminiSchema(request.schema),
    },
  });

  // Thứ tự thử: model người dùng chọn → model chạy tốt lần trước → danh sách mới nhất từ Google
  const queue: string[] = [];
  const remembered = lastWorkingModel.get(apiKey);
  if (model !== 'auto') queue.push(model);
  else if (remembered) queue.push(remembered);

  const tried = new Set<string>();
  let hasLoadedList = false;
  let lastStatus = 0;
  let lastDetail = '';

  while (tried.size < MAX_ATTEMPTS) {
    if (queue.length === 0) {
      if (hasLoadedList) break;
      hasLoadedList = true;
      const models = await listModels(apiKey);
      if (models.length === 0) {
        throw new Error(
          'API Key này không có model Gemini nào khả dụng. Hãy tạo key mới tại aistudio.google.com.'
        );
      }
      queue.push(...models.map((m) => m.id).filter((id) => !tried.has(id)));
      if (queue.length === 0) break;
    }
    const candidate = queue.shift()!;
    if (tried.has(candidate)) continue;
    tried.add(candidate);

    const res = await aiFetch(
      LABEL,
      `${BASE}/models/${encodeURIComponent(candidate)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body,
      },
      request.timeoutMs
    );
    if (res.ok) {
      const text = await readAnswer(res);
      lastWorkingModel.set(apiKey, candidate);
      return { text, model: candidate };
    }

    lastStatus = res.status;
    lastDetail = await readErrorDetail(res);
    const detail = lastDetail.toLowerCase();
    if (res.status === 401 || res.status === 403 || detail.includes('api key')) {
      throw aiError(LABEL, 'bad-key');
    }
    if (res.status === 413 || detail.includes('payload size') || detail.includes('too large')) {
      throw aiError(LABEL, 'too-large');
    }
    // 404: model bị gỡ · 429: hết lượt riêng của model · 5xx: quá tải ·
    // 400 khi tự chọn: model mới chưa nhận kiểu yêu cầu này → thử model kế tiếp
    const canTryAnother =
      [404, 429, 500, 503].includes(res.status) || (res.status === 400 && model === 'auto');
    if (!canTryAnother) break;
  }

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
