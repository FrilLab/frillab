import type { PipelineRepository } from '../db/repository.ts';
import { sha256Hex, stableStringify } from '../lib/hash.ts';
import { toKstDateString } from '../lib/time.ts';
import type { BudgetConfig } from '../types.ts';
import type { AiBudgetDecision, AiGenerateRequest, AiGenerateResponse, AiProvider } from './types.ts';

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.2);
}

export async function computePromptCacheKey(
  provider: string,
  model: string,
  promptVersion: string,
  sourceBundle: Record<string, unknown>,
): Promise<string> {
  return sha256Hex(
    stableStringify({
      provider,
      model,
      promptVersion,
      sourceBundle,
    }),
  );
}

export async function checkDailyBudget(
  repo: PipelineRepository,
  budget: BudgetConfig,
  estimatedInputTokens: number,
  estimatedOutputTokens: number,
  dateKst: string = toKstDateString(),
): Promise<AiBudgetDecision> {
  if (!budget.freeTierOnly || budget.allowSilentPaidFallback) {
    return {
      allowed: false,
      reason: 'Safety guard: paid tier or silent paid fallback is disabled.',
    };
  }

  const usage = await repo.getDailyBudgetUsage(dateKst, budget.provider);

  if (usage.requestCount + 1 > budget.maxDailyRequests) {
    return {
      allowed: false,
      reason: `Daily free-tier request budget reached (${usage.requestCount}/${budget.maxDailyRequests} on ${dateKst}). Processing deferred.`,
    };
  }
  if (usage.inputTokens + estimatedInputTokens > budget.maxDailyInputTokens) {
    return {
      allowed: false,
      reason: `Daily free-tier input token budget reached (${usage.inputTokens}/${budget.maxDailyInputTokens} on ${dateKst}). Processing deferred.`,
    };
  }
  if (usage.outputTokens + estimatedOutputTokens > budget.maxDailyOutputTokens) {
    return {
      allowed: false,
      reason: `Daily free-tier output token budget reached (${usage.outputTokens}/${budget.maxDailyOutputTokens} on ${dateKst}). Processing deferred.`,
    };
  }
  if (
    budget.provider === 'cloudflare-workers-ai' &&
    usage.neuronsUsed + 400 > budget.maxDailyWorkersAiNeurons
  ) {
    return {
      allowed: false,
      reason: `Daily Cloudflare Workers AI free neuron budget reached (${usage.neuronsUsed}/${budget.maxDailyWorkersAiNeurons}). Processing deferred.`,
    };
  }

  return { allowed: true };
}

export async function generateWithCacheAndBudget(
  repo: PipelineRepository,
  provider: AiProvider,
  budget: BudgetConfig,
  req: AiGenerateRequest,
  dateKst: string = toKstDateString(),
): Promise<
  | { status: 'ok'; response: AiGenerateResponse }
  | { status: 'deferred_budget'; reason: string }
> {
  const cacheKey = await computePromptCacheKey(
    provider.kind,
    provider.model,
    req.prompt.promptVersion,
    req.prompt.sourceBundle,
  );

  const cached = await repo.getAiCache(cacheKey);
  if (cached) {
    return {
      status: 'ok',
      response: {
        provider: provider.kind,
        model: cached.model,
        rawText: cached.responseJson,
        inputTokens: 0,
        outputTokens: 0,
        fromCache: true,
      },
    };
  }

  const estIn = estimateTokens(req.prompt.systemPrompt + req.prompt.userPrompt);
  const estOut = 1800;
  const decision = await checkDailyBudget(repo, budget, estIn, estOut, dateKst);
  if (!decision.allowed) {
    return { status: 'deferred_budget', reason: decision.reason };
  }

  const response = await provider.generateJson(req);

  await repo.incrementDailyBudgetUsage(dateKst, provider.kind, {
    requests: 1,
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
    neuronsUsed: response.neuronsUsed ?? 0,
  });

  await repo.saveAiCache({
    cacheKey,
    provider: provider.kind,
    model: response.model,
    promptVersion: req.prompt.promptVersion,
    responseJson: response.rawText,
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
  });

  return { status: 'ok', response };
}
