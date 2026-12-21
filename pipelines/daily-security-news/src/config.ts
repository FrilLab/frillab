import sourcesConfigJson from '../config/sources.json' with { type: 'json' };
import budgetConfigJson from '../config/budget.json' with { type: 'json' };
import scheduleConfigJson from '../config/schedule.json' with { type: 'json' };
import type { AiProviderKind, PipelineConfig, SourceConfigFile } from './types.ts';

export const SOURCES_CONFIG = sourcesConfigJson as SourceConfigFile;
export const SCHEDULE_CONFIG = scheduleConfigJson;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseProvider(value: string | undefined): AiProviderKind {
  if (
    value === 'gemini-free' ||
    value === 'cloudflare-workers-ai' ||
    value === 'manual-json'
  ) {
    return value;
  }
  return (budgetConfigJson.provider as AiProviderKind) ?? 'manual-json';
}

export function loadPipelineConfig(
  env: Record<string, string | undefined>,
): PipelineConfig {
  const freeTierOnly = env.AI_FREE_TIER_ONLY !== 'false';
  if (!freeTierOnly) {
    throw new Error(
      'AI_FREE_TIER_ONLY=false is blocked by safety policy. Obtain explicit owner authorization before activating paid AI tiers.',
    );
  }

  return {
    scheduleTimezone: env.SCHEDULE_TIMEZONE || scheduleConfigJson.timezone || 'Asia/Seoul',
    maxDailyTopics: Math.min(3, parsePositiveInt(env.MAX_DAILY_TOPICS, 3)),
    minRelevanceScore: parsePositiveInt(env.MIN_RELEVANCE_SCORE, 55),
    collectorMaxPagesPerSource: parsePositiveInt(env.COLLECTOR_MAX_PAGES_PER_SOURCE, 2),
    budget: {
      provider: parseProvider(env.AI_PROVIDER),
      freeTierOnly: true,
      allowSilentPaidFallback: false,
      maxDailyRequests: parsePositiveInt(
        env.AI_MAX_DAILY_REQUESTS,
        budgetConfigJson.dailyBudgets.maxRequests,
      ),
      maxDailyInputTokens: parsePositiveInt(
        env.AI_MAX_DAILY_INPUT_TOKENS,
        budgetConfigJson.dailyBudgets.maxInputTokens,
      ),
      maxDailyOutputTokens: parsePositiveInt(
        env.AI_MAX_DAILY_OUTPUT_TOKENS,
        budgetConfigJson.dailyBudgets.maxOutputTokens,
      ),
      maxDailyWorkersAiNeurons: parsePositiveInt(
        env.AI_MAX_DAILY_NEURONS,
        budgetConfigJson.dailyBudgets.maxWorkersAiNeurons,
      ),
    },
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    geminiModel: env.GEMINI_MODEL || budgetConfigJson.providers['gemini-free'].model,
    githubToken: env.GITHUB_TOKEN || undefined,
    nvdApiKey: env.NVD_API_KEY || undefined,
    // Always disabled by default; requires explicit opt-in AND per-episode owner approval
    youtubeAutoPublish: env.YOUTUBE_AUTO_PUBLISH === 'true',
    frilAssetsRoot: env.FRILASSETS_ROOT || undefined,
  };
}
