import type { PipelineConfig } from '../types.ts';
import { GeminiFreeProvider } from './gemini-free.ts';
import { CloudflareWorkersAiProvider, type WorkersAiBinding } from './workers-ai.ts';
import type { AiProvider } from './types.ts';

export function createConfiguredAiProvider(
  config: PipelineConfig,
  options: {
    workersAi?: WorkersAiBinding;
    fetchImpl?: typeof fetch;
  } = {},
): AiProvider | null {
  if (config.budget.provider === 'manual-json') {
    return null;
  }
  if (config.budget.provider === 'gemini-free') {
    if (!config.geminiApiKey) return null;
    return new GeminiFreeProvider(
      config.geminiApiKey,
      config.geminiModel,
      options.fetchImpl,
    );
  }
  if (config.budget.provider === 'cloudflare-workers-ai') {
    if (!options.workersAi) return null;
    return new CloudflareWorkersAiProvider(options.workersAi);
  }
  return null;
}
