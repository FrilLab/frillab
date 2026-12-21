import { fetchWithRetry } from '../lib/http.ts';
import type { AiGenerateRequest, AiGenerateResponse, AiProvider } from './types.ts';

export class GeminiFreeProvider implements AiProvider {
  readonly kind = 'gemini-free' as const;
  readonly model: string;
  readonly isFreeTier = true as const;
  private readonly apiKey: string;
  private readonly fetchImpl?: typeof fetch;

  constructor(apiKey: string, model = 'gemini-2.5-flash', fetchImpl?: typeof fetch) {
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY is missing. Use AI_PROVIDER=manual-json for zero-key fallback, or set a free-tier Google AI Studio API key.',
      );
    }
    this.apiKey = apiKey;
    this.model = model;
    this.fetchImpl = fetchImpl;
  }

  async generateJson(req: AiGenerateRequest): Promise<AiGenerateResponse> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = JSON.stringify({
      systemInstruction: {
        parts: [{ text: req.prompt.systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: req.prompt.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    });

    const res = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      maxRetries: 2,
      fetchImpl: this.fetchImpl,
    });

    if (res.status === 429) {
      throw new Error(
        'Gemini free-tier quota/rate limit reached (HTTP 429). Stopping without switching to any paid provider.',
      );
    }
    if (!res.ok) {
      throw new Error(`Gemini free API error HTTP ${res.status}: ${res.text.slice(0, 300)}`);
    }

    const parsed = JSON.parse(res.text) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    };

    const rawText = parsed.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    if (!rawText.trim()) {
      throw new Error('Gemini free API returned empty JSON response.');
    }

    return {
      provider: this.kind,
      model: this.model,
      rawText: rawText.trim(),
      inputTokens: parsed.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: parsed.usageMetadata?.candidatesTokenCount ?? 0,
      fromCache: false,
    };
  }
}
