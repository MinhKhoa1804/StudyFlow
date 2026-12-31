import {
  aiError,
  aiFetch,
  AiGenerateRequest,
  AiInputPart,
  AiModelInfo,
  AiProvider,
  cachedModelList,
} from './types';

/**
 * ChatGPT (OpenAI) và OpenRouter dùng chung kiểu yêu cầu "chat/completions".
 * OpenRouter là cổng dùng 1 khóa cho rất nhiều model của nhiều hãng, có model miễn phí.
 */
// Các biến STUDYFLOW_*_BASE chỉ dùng khi kiểm thử với máy chủ giả lập trên máy
const OPENAI_BASE = process.env.STUDYFLOW_OPENAI_BASE || 'https://api.openai.com/v1';
const OPENROUTER_BASE = process.env.STUDYFLOW_OPENROUTER_BASE || 'https://openrouter.ai/api/v1';
const LIST_TIMEOUT_MS = 30_000;

/** Khi để "Tự động": ưu tiên model cân bằng giữa chất lượng và giá. */
const OPENAI_PREFERRED = ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'];
const OPENROUTER_FREE = 'openrouter/free';
const MAX_PAID_MODELS = 60;

function toChatPart(part: AiInputPart): Record<string, unknown> {
  if (part.kind === 'text') return { type: 'text', text: part.text };
  const dataUrl = `data:${part.mimeType};base64,${part.base64}`;
  return part.mimeType === 'application/pdf'
    ? { type: 'file', file: { filename: part.name, file_data: dataUrl } }
    : { type: 'image_url', image_url: { url: dataUrl } };
}

function failureFor(label: string, status: number, detail: string): Error {
  const lower = detail.toLowerCase();
  if (status === 402 || lower.includes('insufficient_quota') || lower.includes('exceeded your current quota')) {
    return aiError(label, 'no-credit');
  }
  if (status === 401 || status === 403) return aiError(label, 'bad-key');
  if (status === 413) return aiError(label, 'too-large');
  if (status === 429) return aiError(label, 'rate-limit');
  if (status >= 500) return aiError(label, 'overloaded');
  return new Error(`Lỗi từ máy chủ ${label} (mã ${status})${detail ? `: ${detail}` : '.'}`);
}

async function readFailure(label: string, res: Response): Promise<Error> {
  let detail = '';
  try {
    const body = (await res.json()) as { error?: { message?: string; code?: string | number } };
    detail = [body.error?.message, body.error?.code].filter(Boolean).join(' · ');
  } catch {
    // Máy chủ không trả JSON → chỉ dùng mã lỗi
  }
  return failureFor(label, res.status, detail);
}

async function getJson<T>(label: string, url: string, apiKey: string): Promise<T> {
  const res = await aiFetch(
    label,
    url,
    { headers: { Authorization: `Bearer ${apiKey}` } },
    LIST_TIMEOUT_MS
  );
  if (!res.ok) throw await readFailure(label, res);
  return (await res.json()) as T;
}

async function chat(
  label: string,
  base: string,
  request: AiGenerateRequest,
  model: string,
  extra: Record<string, unknown> = {}
): Promise<{ text: string; model: string }> {
  const res = await aiFetch(
    label,
    `${base}/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.parts.map(toChatPart) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'studyflow_answer', strict: true, schema: request.schema },
        },
        ...extra,
      }),
    },
    request.timeoutMs
  );
  if (!res.ok) throw await readFailure(label, res);

  const data = (await res.json()) as {
    model?: string;
    choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[];
    error?: { message?: string; code?: number };
  };
  // OpenRouter có thể báo lỗi của hãng phía sau trong phản hồi 200
  if (data.error) throw failureFor(label, Number(data.error.code) || 500, data.error.message ?? '');
  const choice = data.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') {
    throw aiError(label, 'refused');
  }
  if (choice?.finish_reason === 'length') throw aiError(label, 'cut-off');
  const text = choice?.message?.content?.trim();
  if (!text) throw aiError(label, 'empty');
  return { text, model: data.model || model };
}

// ---------- ChatGPT ----------
const OPENAI_LABEL = 'ChatGPT';
const OPENAI_EXCLUDED = /audio|realtime|image|transcribe|tts|search|codex|instruct|live|\d{4}-\d{2}-\d{2}$/;

const listOpenAiModels = cachedModelList(async (apiKey) => {
  const data = await getJson<{ data?: { id: string; created?: number }[] }>(
    OPENAI_LABEL,
    `${OPENAI_BASE}/models`,
    apiKey
  );
  const rank = (id: string) => {
    const index = OPENAI_PREFERRED.indexOf(id);
    return index === -1 ? OPENAI_PREFERRED.length : index;
  };
  return (data.data ?? [])
    .filter((m) => /^gpt-\d/.test(m.id) && !OPENAI_EXCLUDED.test(m.id))
    .sort((a, b) => rank(a.id) - rank(b.id) || (b.created ?? 0) - (a.created ?? 0))
    .map((m) => ({ id: m.id, label: m.id.replace(/^gpt/, 'GPT') }));
});

export const openAiProvider: AiProvider = {
  label: OPENAI_LABEL,
  listModels: listOpenAiModels,
  async generate(request) {
    let model = request.model;
    if (model === 'auto') {
      model = (await listOpenAiModels(request.apiKey))[0]?.id ?? OPENAI_PREFERRED[0];
    }
    return chat(OPENAI_LABEL, OPENAI_BASE, request, model);
  },
};

// ---------- OpenRouter ----------
const OPENROUTER_LABEL = 'OpenRouter';
/** Model tự đọc được file PDF; model khác nhờ OpenRouter tách chữ từ PDF (loại miễn phí). */
const nativePdfModels = new Set<string>();

const listOpenRouterModels = cachedModelList(async (apiKey) => {
  // Danh sách model của OpenRouter ai cũng xem được → kiểm tra khóa riêng
  await getJson(OPENROUTER_LABEL, `${OPENROUTER_BASE}/key`, apiKey);
  const data = await getJson<{
    data?: {
      id: string;
      name?: string;
      created?: number;
      architecture?: { input_modalities?: string[] };
      pricing?: { prompt?: string; completion?: string };
    }[];
  }>(OPENROUTER_LABEL, `${OPENROUTER_BASE}/models?supported_parameters=structured_outputs`, apiKey);

  const free: AiModelInfo[] = [];
  const paid: AiModelInfo[] = [];
  for (const m of [...(data.data ?? [])].sort((a, b) => (b.created ?? 0) - (a.created ?? 0))) {
    if (m.id === OPENROUTER_FREE) continue;
    if (m.architecture?.input_modalities?.includes('file')) nativePdfModels.add(m.id);
    const isFree =
      m.id.endsWith(':free') || (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0);
    const info = { id: m.id, label: m.name?.trim() || m.id };
    if (isFree) free.push({ ...info, group: 'Miễn phí' });
    else if (paid.length < MAX_PAID_MODELS) paid.push({ ...info, group: 'Trả phí' });
  }
  return [
    { id: OPENROUTER_FREE, label: 'Tự chọn trong các model miễn phí', group: 'Miễn phí' },
    ...free,
    ...paid,
  ];
});

export const openRouterProvider: AiProvider = {
  label: OPENROUTER_LABEL,
  listModels: listOpenRouterModels,
  async generate(request) {
    const model = request.model === 'auto' ? OPENROUTER_FREE : request.model;
    const hasPdf = request.parts.some((p) => p.kind === 'file' && p.mimeType === 'application/pdf');
    const extra: Record<string, unknown> = {};
    if (hasPdf) {
      if (model !== OPENROUTER_FREE) await listOpenRouterModels(request.apiKey);
      extra.plugins = [
        {
          id: 'file-parser',
          pdf: { engine: nativePdfModels.has(model) ? 'native' : 'cloudflare-ai' },
        },
      ];
    }
    return chat(OPENROUTER_LABEL, OPENROUTER_BASE, request, model, extra);
  },
};
