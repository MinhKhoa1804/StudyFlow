import { claudeProvider } from './claude';
import { geminiProvider } from './gemini';
import { openAiProvider, openRouterProvider } from './openai';
import type { AiProvider, AiProviderId } from './types';

export const AI_PROVIDERS: Record<AiProviderId, AiProvider> = {
  gemini: geminiProvider,
  claude: claudeProvider,
  openai: openAiProvider,
  openrouter: openRouterProvider,
};
