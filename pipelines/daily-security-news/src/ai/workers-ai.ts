import { estimateTokens } from './budget.ts';
import type { AiGenerateRequest, AiGenerateResponse, AiProvider } from './types.ts';

export type WorkersAiBinding = {
  run(
    model: string,
    input: {
      messages: Array<{ role: 'system' | 'user'; content: string }>;
      temperature?: number;
      max_tokens?: number;
    },
  ): Promise<{ response?: string }>;
};

export class CloudflareWorkersAiProvider implements AiProvider {
  readonly kind = 'cloudflare-workers-ai' as const;
  readonly model: string;
  readonly isFreeTier = true as const;
  private readonly binding: WorkersAiBinding;

  constructor(
    binding: WorkersAiBinding,
    model = '@cf/meta/llama-3.1-8b-instruct',
  ) {
    this.binding = binding;
    this.model = model;
  }

  async generateJson(req: AiGenerateRequest): Promise<AiGenerateResponse> {
    const out = await this.binding.run(this.model, {
      messages: [
        { role: 'system', content: req.prompt.systemPrompt },
        { role: 'user', content: req.prompt.userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 1800,
    });
    const rawText = (out.response ?? '').trim();
    const inputTokens = estimateTokens(req.prompt.systemPrompt + req.prompt.userPrompt);
    const outputTokens = estimateTokens(rawText);
    // Conservative neuron estimate for free-tier budgeting
    const neuronsUsed = Math.ceil((inputTokens + outputTokens) * 0.15);

    return {
      provider: this.kind,
      model: this.model,
      rawText,
      inputTokens,
      outputTokens,
      neuronsUsed,
      fromCache: false,
    };
  }
}
