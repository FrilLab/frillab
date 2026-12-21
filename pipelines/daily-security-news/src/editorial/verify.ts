import type {
  CanonicalAdvisory,
  EditorialRecord,
  RawAdvisoryInput,
  VerificationIssue,
  VerificationReport,
} from '../types.ts';
import { nowIso } from '../lib/time.ts';
import { validateEditorialRecord } from './schema.ts';

const ID_PATTERN = /\b(?:CVE-\d{4}-\d{4,7}|GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})\b/gi;
const VERSION_PATTERN = /\b\d+\.\d+\.\d+(?:-[a-z0-9.]+)?\b/gi;

export function verifyEditorialRecordAgainstSources(
  record: EditorialRecord,
  advisory: CanonicalAdvisory,
  rawSources: RawAdvisoryInput[],
): VerificationReport {
  const issues: VerificationIssue[] = [];
  const schemaCheck = validateEditorialRecord(record);
  for (const err of schemaCheck.errors) {
    issues.push({ level: 'error', code: 'SCHEMA_INVALID', message: err });
  }
  for (const warn of schemaCheck.warnings) {
    issues.push({ level: 'warning', code: 'SCHEMA_WARNING', message: warn });
  }

  if (record.canonicalId.toUpperCase() !== advisory.canonicalId.toUpperCase()) {
    issues.push({
      level: 'error',
      code: 'CANONICAL_ID_MISMATCH',
      message: `Record canonicalId (${record.canonicalId}) does not match advisory (${advisory.canonicalId}).`,
    });
  }

  if (advisory.status === 'withdrawn' || advisory.status === 'merged') {
    issues.push({
      level: 'error',
      code: advisory.status === 'merged' ? 'ADVISORY_MERGED' : 'ADVISORY_WITHDRAWN',
      message:
        advisory.status === 'merged'
          ? 'Source advisory was consolidated into another canonical record; cannot approve duplicate.'
          : 'Source advisory has been withdrawn; cannot approve for publication.',
    });
  }

  // Allowed official source URLs from actually fetched records (and official references)
  const allowedUrls = new Set<string>([
    advisory.primaryUrl,
    ...advisory.sourceUrls.map((s) => s.url),
    ...rawSources.flatMap((r) => [r.url, ...r.references]),
  ]);

  const verifiedSourceUrls: string[] = [];
  for (const src of record.officialSources) {
    if (!allowedUrls.has(src.url)) {
      issues.push({
        level: 'error',
        code: 'UNVERIFIED_SOURCE_URL',
        message: `Cited source URL not present in collected official sources: ${src.url}`,
      });
    } else {
      verifiedSourceUrls.push(src.url);
    }
  }

  // Check every claim's source URL and evidence quote grounding
  const combinedSourceCorpus = [
    advisory.title,
    advisory.summary,
    ...advisory.affectedVersions,
    ...advisory.fixedVersions,
    ...advisory.aliases,
    ...rawSources.map((r) => `${r.title} ${r.summary} ${r.affectedVersions.join(' ')} ${r.fixedVersions.join(' ')}`),
  ]
    .join(' ')
    .toLowerCase();

  for (const [idx, claim] of record.claims.entries()) {
    if (!allowedUrls.has(claim.sourceUrl)) {
      issues.push({
        level: 'error',
        code: 'CLAIM_UNVERIFIED_URL',
        message: `claims[${idx}] references unverified URL: ${claim.sourceUrl}`,
      });
    }
    if (claim.verificationStatus === 'disputed') {
      issues.push({
        level: 'warning',
        code: 'CLAIM_DISPUTED',
        message: `claims[${idx}] is marked disputed and requires manual owner review: ${claim.claim}`,
      });
    }
    // Check that core tokens of evidenceQuote appear in collected source corpus
    const quoteTokens = claim.evidenceQuote
      .toLowerCase()
      .replace(/[^a-z0-9.\-_]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 4);
    if (quoteTokens.length >= 2) {
      const matched = quoteTokens.filter((t) => combinedSourceCorpus.includes(t));
      const matchRatio = matched.length / quoteTokens.length;
      if (matchRatio < 0.5) {
        issues.push({
          level: 'warning',
          code: 'EVIDENCE_QUOTE_LOW_OVERLAP',
          message: `claims[${idx}].evidenceQuote has low token overlap (${Math.round(matchRatio * 100)}%) with fetched source text; verify manually.`,
        });
      }
    }
  }

  // Check that all CVE/GHSA identifiers mentioned in the record exist in collected aliases/corpus
  const allowedIds = new Set<string>(
    [
      advisory.canonicalId,
      ...advisory.aliases,
      ...(combinedSourceCorpus.match(ID_PATTERN) ?? []),
    ].map((id) => id.toUpperCase()),
  );

  const recordFullText = [
    record.headlineKo,
    record.whatHappened,
    record.whyItMatters,
    record.confirmedAffectedVersions,
    record.confirmedRemediation,
    ...record.developerChecklist,
    ...record.koreanScript.segments.map((s) => `${s.onScreenTitle} ${s.onScreenBullets.join(' ')} ${s.narrationKo}`),
  ].join(' ');

  const verifiedIdentifiers = new Set<string>();
  for (const foundId of recordFullText.match(ID_PATTERN) ?? []) {
    const upper = foundId.toUpperCase();
    if (!allowedIds.has(upper)) {
      issues.push({
        level: 'error',
        code: 'INVENTED_IDENTIFIER',
        message: `Script/record mentions identifier "${upper}" that does not appear in verified sources.`,
      });
    } else {
      verifiedIdentifiers.add(upper);
    }
  }

  // Check version strings across all publication-facing copy (summaries, checklist, script, captions)
  const checkedVersions = new Set<string>();
  for (const ver of recordFullText.match(VERSION_PATTERN) ?? []) {
    const lower = ver.toLowerCase();
    if (checkedVersions.has(lower)) continue;
    checkedVersions.add(lower);
    if (!combinedSourceCorpus.includes(lower)) {
      issues.push({
        level: 'error',
        code: 'UNVERIFIED_VERSION',
        message: `Version "${ver}" in editorial record or video script was not found in collected official source text.`,
      });
    }
  }

  // Check exploitation claims when not in KEV and not mentioned in sources
  const claimsExploited = /실제\s*공격에\s*악용되고\s*있|현재\s*악용\s*확인|actively\s*exploited/i.test(
    recordFullText,
  );
  if (
    claimsExploited &&
    !advisory.isKev &&
    !/actively exploited|in the wild/i.test(combinedSourceCorpus)
  ) {
    issues.push({
      level: 'error',
      code: 'UNVERIFIED_EXPLOITATION_CLAIM',
      message: 'Script claims active exploitation, but advisory is not in CISA KEV and sources do not confirm active exploitation.',
    });
  }

  // Check anti-verbatim copy: ensure Korean explanation is not raw English copy-paste
  const summaryPrefix = advisory.summary.trim().slice(0, 80).toLowerCase();
  if (
    summaryPrefix.length >= 40 &&
    record.whatHappened.toLowerCase().includes(summaryPrefix)
  ) {
    issues.push({
      level: 'error',
      code: 'VERBATIM_ADVISORY_COPY',
      message: 'whatHappened copies raw advisory text verbatim instead of providing original Korean developer explanation.',
    });
  }

  // Flag multi-source conflicts for manual review
  if (advisory.conflictFlag) {
    issues.push({
      level: 'warning',
      code: 'SOURCE_DISAGREEMENT',
      message: `Official sources disagree (${advisory.conflictNotes.join(' | ')}). Manual owner review required.`,
    });
  }

  const hasErrors = issues.some((i) => i.level === 'error');
  const requiresManualReview =
    hasErrors ||
    advisory.conflictFlag ||
    issues.some((i) => i.code === 'CLAIM_DISPUTED' || i.code === 'EVIDENCE_QUOTE_LOW_OVERLAP');

  return {
    passed: !hasErrors,
    requiresManualReview,
    checkedAt: nowIso(),
    issues,
    verifiedSourceUrls: Array.from(new Set(verifiedSourceUrls)),
    verifiedIdentifiers: Array.from(verifiedIdentifiers),
    sourceConflictDetected: advisory.conflictFlag,
  };
}
