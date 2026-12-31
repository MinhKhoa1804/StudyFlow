import Anthropic from '@anthropic-ai/sdk';
import { aiError, AiGenerateRequest, AiInputPart, AiProvider, cachedModelList } from './types';

const LABEL = 'Claude';
/** Model khi người dùng để "Tự động". */
const DEFAULT_MODEL = 'claude-opus-5-6';
const MAX_TOKENS = 16_000;

/**
 * Các model có bộ lọc an toàn có thể từ chối nhầm: cho phép máy chủ Claude tự chuyển câu hỏi
 * sang model dự phòng. Model khác không nhận tham số này.
 */
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/;

function createClient(apiKey: string, timeoutMs: number): Anthropic {
  return new Anthropic({
    apiKey,
    authToken: null,
    // STUDYFLOW_ANTHROPIC_BASE chỉ dùng khi kiểm thử với máy chủ giả lập trên máy
    baseURL: process.env.STUDYFLOW_ANTHROPIC_BASE || 'https://api.anthropic.com',
    timeout: timeoutMs,
    maxRetries: 1,
  });
}

function toVietnamese(err: unknown): Error {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return aiError(LABEL, 'timeout');
  if (err instanceof Anthropic.APIConnectionError) return aiError(LABEL, 'network');
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return aiError(LABEL, 'bad-key');
  }
  if (err instanceof Anthropic.RateLimitError) return aiError(LABEL, 'rate-limit');
  if (err instanceof Anthropic.APIError) {
    if (/credit balance/i.test(err.message)) return aiError(LABEL, 'no-credit');
    if (err.status === 413) return aiError(LABEL, 'too-large');
    if ((err.status ?? 0) >= 500) return aiError(LABEL, 'overloaded');
    return new Error(`Lỗi từ máy chủ Claude (mã ${err.status ?? '?'}): ${err.message}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

const modelsWithoutEffort = new Set<string>();

const listModels = cachedModelList(async (apiKey) => {
  const models: { id: string; label: string }[] = [];
  try {
    for await (const model of createClient(apiKey, 30_000).models.list()) {
      const caps = model.capabilities;
      if (caps && !caps.structured_outputs.supported) continue;
      if (caps && !caps.effort.supported) modelsWithoutEffort.add(model.id);
      models.push({ id: model.id, label: model.display_name || model.id });
    }
  } catch (err) {
    throw toVietnamese(err);
  }
  // Máy chủ trả về từ mới tới cũ; đưa model mặc định lên đầu
  return models.sort(
    (a, b) => Number(b.id === DEFAULT_MODEL) - Number(a.id === DEFAULT_MODEL)
  );
});

function toBlock(part: AiInputPart): Anthropic.Beta.BetaContentBlockParam {
  if (part.kind === 'text') return { type: 'text', text: part.text };
  if (part.mimeType === 'application/pdf') {
    return {
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: part.base64 },
    };
  }
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: part.mimeType as Anthropic.Beta.BetaBase64ImageSource['media_type'],
      data: part.base64,
    },
  };
}

async function generate(request: AiGenerateRequest): Promise<{ text: string; model: string }> {
  const model = request.model === 'auto' ? DEFAULT_MODEL : request.model;
  if (request.model !== 'auto') await listModels(request.apiKey); // biết model nào không nhận "effort"

  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await createClient(request.apiKey, request.timeoutMs).beta.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system: request.system,
      messages: [{ role: 'user', content: request.parts.map(toBlock) }],
      output_config: {
        format: { type: 'json_schema', schema: request.schema },
        ...(modelsWithoutEffort.has(model) ? {} : { effort: 'medium' as const }),
      },
      ...(FALLBACK_MODELS.test(model)
        ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
        : {}),
    });
  } catch (err) {
    throw toVietnamese(err);
  }

  if (response.stop_reason === 'refusal') throw aiError(LABEL, 'refused');
  if (response.stop_reason === 'max_tokens') throw aiError(LABEL, 'cut-off');
  if (response.stop_reason === 'schema_enforcement_failed') throw aiError(LABEL, 'empty');
  const text = response.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim();
  if (!text) throw aiError(LABEL, 'empty');
  return { text, model: response.model };
}

export const claudeProvider: AiProvider = { label: LABEL, listModels, generate };
