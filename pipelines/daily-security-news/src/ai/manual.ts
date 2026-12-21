import type { BuiltEditorialPrompt } from '../editorial/prompt.ts';
import { validateEditorialRecord } from '../editorial/schema.ts';
import type { EditorialRecord } from '../types.ts';

export type ManualPromptPack = {
  schemaVersion: 'manual-prompt-pack/v1';
  episodeId: string;
  canonicalId: string;
  promptVersion: string;
  generatedAt: string;
  instructionsKo: string;
  systemPrompt: string;
  userPrompt: string;
  expectedOutputSchemaRef: string;
};

export function createManualPromptPack(
  episodeId: string,
  canonicalId: string,
  prompt: BuiltEditorialPrompt,
): ManualPromptPack {
  return {
    schemaVersion: 'manual-prompt-pack/v1',
    episodeId,
    canonicalId,
    promptVersion: prompt.promptVersion,
    generatedAt: new Date().toISOString(),
    instructionsKo:
      '무료 AI API 할당량을 사용하지 않거나 수동 편집 시, systemPrompt와 userPrompt를 신뢰하는 AI 도구에 입력한 뒤 반환된 JSON을 `npm run cli -- import-draft --episode <episodeId> --file <draft.json>` 명령으로 가져오세요.',
    systemPrompt: prompt.systemPrompt,
    userPrompt: prompt.userPrompt,
    expectedOutputSchemaRef: 'schemas/editorial-record.v1.schema.json',
  };
}

export function parseManualEditorialJson(rawJsonText: string): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  record?: EditorialRecord;
} {
  const cleaned = rawJsonText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
      warnings: [],
    };
  }
  return validateEditorialRecord(parsed);
}
