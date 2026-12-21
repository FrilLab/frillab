import type { EditorialRecord, ScriptSegmentRole, TechCategory, TrustTier } from '../types.ts';

const VALID_CATEGORIES = new Set<TechCategory>([
  'nodejs_npm',
  'react_nextjs_js_ts',
  'java_spring',
  'docker_cloud',
  'github_supply_chain',
  'postgres_redis_devtools',
]);

const VALID_TRUST_TIERS = new Set<TrustTier>([
  'vendor',
  'aggregator_verified',
  'aggregator',
  'enrichment',
]);

const VALID_ROLES = new Set<ScriptSegmentRole>([
  'hook',
  'what_happened',
  'why_it_matters',
  'remediation',
  'checklist',
  'outro',
]);

const SENSATIONAL_TERMS = [
  '충격',
  '대참사',
  '완전 붕괴',
  '무조건 해킹',
  '전부 털',
  '역대 최악',
  '초비상',
  '당장 망',
  '100% 해킹',
];

export type SchemaValidationResult = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  record?: EditorialRecord;
};

function isNonEmptyString(value: unknown, minLen = 1): value is string {
  return typeof value === 'string' && value.trim().length >= minLen;
}

export function validateEditorialRecord(input: unknown): SchemaValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['Editorial record must be a JSON object.'], warnings };
  }
  const obj = input as Record<string, unknown>;

  if (obj.schemaVersion !== 'editorial-record/v1') {
    errors.push('schemaVersion must be "editorial-record/v1".');
  }
  if (!isNonEmptyString(obj.canonicalId, 3)) errors.push('canonicalId is required.');
  if (typeof obj.category !== 'string' || !VALID_CATEGORIES.has(obj.category as TechCategory)) {
    errors.push(`category must be one of: ${Array.from(VALID_CATEGORIES).join(', ')}.`);
  }
  if (!isNonEmptyString(obj.headlineKo, 8) || (obj.headlineKo as string).length > 70) {
    errors.push('headlineKo must be 8–70 characters.');
  }
  if (!isNonEmptyString(obj.whatHappened, 20)) errors.push('whatHappened must be at least 20 chars.');
  if (!isNonEmptyString(obj.affectedProduct, 2)) errors.push('affectedProduct is required.');
  if (!isNonEmptyString(obj.whyItMatters, 20)) errors.push('whyItMatters must be at least 20 chars.');
  if (!isNonEmptyString(obj.confirmedAffectedVersions, 2)) {
    errors.push('confirmedAffectedVersions is required (state unconfirmed explicitly if unavailable).');
  }
  if (!isNonEmptyString(obj.confirmedRemediation, 5)) {
    errors.push('confirmedRemediation is required.');
  }

  if (
    !Array.isArray(obj.developerChecklist) ||
    obj.developerChecklist.length < 2 ||
    obj.developerChecklist.length > 4 ||
    !obj.developerChecklist.every((x) => isNonEmptyString(x, 5))
  ) {
    errors.push('developerChecklist must contain 2–4 actionable items.');
  }

  if (!Array.isArray(obj.officialSources) || obj.officialSources.length < 1) {
    errors.push('officialSources must contain at least 1 official source.');
  } else {
    for (const [idx, s] of obj.officialSources.entries()) {
      const src = s as Record<string, unknown>;
      if (!isNonEmptyString(src?.label, 2)) errors.push(`officialSources[${idx}].label is invalid.`);
      if (!isNonEmptyString(src?.url, 10) || !String(src.url).startsWith('https://')) {
        errors.push(`officialSources[${idx}].url must be an HTTPS URL.`);
      }
      if (!VALID_TRUST_TIERS.has(src?.trustTier as TrustTier)) {
        errors.push(`officialSources[${idx}].trustTier is invalid.`);
      }
    }
  }

  if (!Array.isArray(obj.uncertainties) || !obj.uncertainties.every((x) => isNonEmptyString(x, 4))) {
    errors.push('uncertainties must be an array of strings.');
  }

  if (!Array.isArray(obj.claims) || obj.claims.length < 3) {
    errors.push('claims must contain at least 3 source-backed material claims.');
  } else {
    for (const [idx, c] of obj.claims.entries()) {
      const cl = c as Record<string, unknown>;
      if (!isNonEmptyString(cl?.claim, 5)) errors.push(`claims[${idx}].claim is required.`);
      if (!isNonEmptyString(cl?.evidenceQuote, 5)) {
        errors.push(`claims[${idx}].evidenceQuote is required.`);
      }
      if (!isNonEmptyString(cl?.sourceUrl, 10) || !String(cl.sourceUrl).startsWith('https://')) {
        errors.push(`claims[${idx}].sourceUrl must be an HTTPS URL.`);
      }
      if (
        cl?.verificationStatus !== 'confirmed' &&
        cl?.verificationStatus !== 'uncertain' &&
        cl?.verificationStatus !== 'disputed'
      ) {
        errors.push(`claims[${idx}].verificationStatus must be confirmed|uncertain|disputed.`);
      }
    }
  }

  const script = obj.koreanScript as Record<string, unknown> | undefined;
  if (!script || typeof script !== 'object') {
    errors.push('koreanScript is required.');
  } else {
    if (
      typeof script.estimatedSeconds !== 'number' ||
      script.estimatedSeconds < 30 ||
      script.estimatedSeconds > 60
    ) {
      errors.push('koreanScript.estimatedSeconds must be between 30 and 60.');
    }
    if (!Array.isArray(script.segments) || script.segments.length < 5 || script.segments.length > 7) {
      errors.push('koreanScript.segments must contain 5–7 segments.');
    } else {
      const roles = new Set<string>();
      let totalSeconds = 0;
      for (const [idx, seg] of script.segments.entries()) {
        const s = seg as Record<string, unknown>;
        if (!isNonEmptyString(s?.id, 2)) errors.push(`segments[${idx}].id is required.`);
        if (!VALID_ROLES.has(s?.role as ScriptSegmentRole)) {
          errors.push(`segments[${idx}].role is invalid.`);
        } else {
          roles.add(String(s.role));
        }
        if (!isNonEmptyString(s?.onScreenTitle, 2) || String(s.onScreenTitle).length > 42) {
          errors.push(`segments[${idx}].onScreenTitle must be 2–42 chars.`);
        }
        if (
          !Array.isArray(s?.onScreenBullets) ||
          s.onScreenBullets.length < 1 ||
          s.onScreenBullets.length > 3
        ) {
          errors.push(`segments[${idx}].onScreenBullets must have 1–3 items.`);
        }
        if (!isNonEmptyString(s?.narrationKo, 10) || String(s.narrationKo).length > 280) {
          errors.push(`segments[${idx}].narrationKo must be 10–280 chars.`);
        }
        if (typeof s?.targetSeconds !== 'number' || s.targetSeconds < 3 || s.targetSeconds > 16) {
          errors.push(`segments[${idx}].targetSeconds must be 3–16.`);
        } else {
          totalSeconds += s.targetSeconds;
        }
      }
      for (const requiredRole of ['hook', 'what_happened', 'remediation', 'checklist']) {
        if (!roles.has(requiredRole)) {
          errors.push(`koreanScript.segments must include a "${requiredRole}" segment.`);
        }
      }
      if (totalSeconds < 30 || totalSeconds > 60) {
        errors.push(`Sum of segment targetSeconds (${totalSeconds}s) must be within 30–60s.`);
      }
    }
  }

  const disclosure = obj.aiDisclosure as Record<string, unknown> | undefined;
  if (!disclosure || typeof disclosure !== 'object') {
    errors.push('aiDisclosure is required.');
  } else {
    if (typeof disclosure.assistedScript !== 'boolean') {
      errors.push('aiDisclosure.assistedScript must be boolean.');
    }
    if (typeof disclosure.syntheticVoice !== 'boolean') {
      errors.push('aiDisclosure.syntheticVoice must be boolean.');
    }
    if (typeof disclosure.containsAlteredRealisticMedia !== 'boolean') {
      errors.push('aiDisclosure.containsAlteredRealisticMedia must be boolean.');
    }
    if (!isNonEmptyString(disclosure.disclosureTextKo, 5)) {
      errors.push('aiDisclosure.disclosureTextKo is required.');
    }
  }

  // Editorial quality: sensationalism check
  const allCopy = [
    String(obj.headlineKo ?? ''),
    String(obj.whatHappened ?? ''),
    String(obj.whyItMatters ?? ''),
    ...(Array.isArray(script?.segments)
      ? (script.segments as Array<Record<string, unknown>>).map(
          (s) => `${String(s.onScreenTitle ?? '')} ${String(s.narrationKo ?? '')}`,
        )
      : []),
  ].join(' ');

  for (const term of SENSATIONAL_TERMS) {
    if (allCopy.includes(term)) {
      errors.push(`Sensationalized/clickbait wording detected: "${term}". Keep tone factual and educational.`);
    }
  }

  // Check Hangul ratio in Korean narration so English advisory text isn't read verbatim
  if (Array.isArray(script?.segments)) {
    const narrationText = (script.segments as Array<Record<string, unknown>>)
      .map((s) => String(s.narrationKo ?? ''))
      .join(' ');
    const hangulCount = (narrationText.match(/[가-힣]/g) ?? []).length;
    if (hangulCount < 100) {
      warnings.push(
        `Low Korean narration character count (${hangulCount} Hangul chars). Verify original Korean educational explanation.`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    record: errors.length === 0 ? (obj as unknown as EditorialRecord) : undefined,
  };
}
