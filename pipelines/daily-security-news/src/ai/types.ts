import type { BuiltEditorialPrompt } from '../editorial/prompt.ts';
import type { AiProviderKind } from '../types.ts';

export type AiGenerateRequest = {
  episodeId: string;
  prompt: BuiltEditorialPrompt;
};

export type AiGenerateResponse = {
  provider: AiProviderKind;
  model: string;
  rawText: string;
  inputTokens: number;
  outputTokens: number;
  neuronsUsed?: number;
  fromCache: boolean;
};

export type AiBudgetDecision =
  | { allowed: true }
  | { allowed: false; reason: string };

export interface AiProvider {
  readonly kind: AiProviderKind;
  readonly model: string;
  readonly isFreeTier: true;
  generateJson(req: AiGenerateRequest): Promise<AiGenerateResponse>;
}
