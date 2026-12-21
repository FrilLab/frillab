import type { PipelineRepository } from '../db/repository.ts';
import { daysBetweenIso, toKstDateString } from '../lib/time.ts';
import type { CanonicalAdvisory, EpisodeRow, PipelineConfig } from '../types.ts';

export type ScoredCandidate = {
  advisory: CanonicalAdvisory;
  score: number;
  reasons: string[];
  eligible: boolean;
  skipReason?: string;
};

const HIGH_IMPACT_PATTERNS: Array<{ pattern: RegExp; bonus: number; reason: string }> = [
  {
    pattern: /remote code execution|\brce\b|arbitrary code/i,
    bonus: 15,
    reason: 'Remote/arbitrary code execution impact',
  },
  {
    pattern: /authentication bypass|authorization bypass|privilege escalation/i,
    bonus: 12,
    reason: 'Authentication/authorization bypass or privilege escalation',
  },
  {
    pattern: /deserialization|prototype pollution|sql injection|path traversal|ssrf/i,
    bonus: 10,
    reason: 'High-value developer vulnerability class',
  },
  {
    pattern: /supply chain|malicious package|dependency confusion|github actions/i,
    bonus: 12,
    reason: 'Software supply-chain security relevance',
  },
  {
    pattern: /json\.parse|denial of service|heap|memory|crash/i,
    bonus: 8,
    reason: 'Runtime stability or parser security impact',
  },
];

export function scoreAdvisoryDeterministically(
  advisory: CanonicalAdvisory,
  referenceDate: Date = new Date(),
): ScoredCandidate {
  const reasons: string[] = [];

  if (advisory.status === 'withdrawn' || advisory.status === 'merged') {
    return {
      advisory,
      score: 0,
      reasons: [],
      eligible: false,
      skipReason:
        advisory.status === 'merged'
          ? 'Advisory was consolidated into another canonical record'
          : 'Advisory is withdrawn',
    };
  }

  if (advisory.categories.length === 0) {
    return {
      advisory,
      score: 0,
      reasons: [],
      eligible: false,
      skipReason: 'Outside initial developer technology categories',
    };
  }

  let score = 20;
  reasons.push(`Matched target categories: ${advisory.categories.join(', ')}`);

  // Severity weight
  if (advisory.severity === 'CRITICAL') {
    score += 30;
    reasons.push('Severity CRITICAL (+30)');
  } else if (advisory.severity === 'HIGH') {
    score += 22;
    reasons.push('Severity HIGH (+22)');
  } else if (advisory.severity === 'MEDIUM') {
    score += 10;
    reasons.push('Severity MEDIUM (+10)');
  } else if (advisory.severity === 'LOW') {
    score += 2;
  }

  // Confirmed active exploitation (CISA KEV)
  if (advisory.isKev) {
    score += 25;
    reasons.push('Confirmed in CISA KEV catalog (+25)');
  }

  // Official vendor advisory preference
  const hasVendorSource = advisory.sourceUrls.some((s) => s.trustTier === 'vendor');
  if (hasVendorSource) {
    score += 14;
    reasons.push('Official vendor advisory available (+14)');
  }

  // Multi-source corroboration
  if (advisory.sourceCount >= 2) {
    score += 6;
    reasons.push(`Corroborated across ${advisory.sourceCount} official sources (+6)`);
  }

  // Confirmed remediation availability
  if (advisory.fixedVersions.length > 0) {
    score += 8;
    reasons.push('Confirmed patched/fixed version listed (+8)');
  }

  // Recency
  const ageDays = daysBetweenIso(
    advisory.publishedAt ?? advisory.modifiedAt ?? advisory.firstCollectedAt,
    referenceDate,
  );
  if (ageDays <= 3) {
    score += 12;
    reasons.push('Published/updated within 3 days (+12)');
  } else if (ageDays <= 7) {
    score += 8;
    reasons.push('Published/updated within 7 days (+8)');
  } else if (ageDays <= 14) {
    score += 4;
    reasons.push('Published/updated within 14 days (+4)');
  } else if (ageDays > 30) {
    score -= 20;
    reasons.push('Older than 30 days (-20)');
  }

  const combinedText = `${advisory.title} ${advisory.summary}`;
  for (const rule of HIGH_IMPACT_PATTERNS) {
    if (rule.pattern.test(combinedText)) {
      score += rule.bonus;
      reasons.push(`${rule.reason} (+${rule.bonus})`);
      break;
    }
  }

  return {
    advisory,
    score: Math.max(0, Math.min(100, score)),
    reasons,
    eligible: true,
  };
}

export function buildEpisodeId(dateKst: string, canonicalId: string): string {
  const slug = canonicalId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${dateKst}-${slug}`;
}

export type SelectionRunResult = {
  targetDateKst: string;
  evaluatedCount: number;
  selectedEpisodes: EpisodeRow[];
  topCandidates: Array<{
    canonicalId: string;
    title: string;
    score: number;
    categories: string[];
    eligible: boolean;
    skipReason?: string;
    alreadyHasEpisode: boolean;
  }>;
  skippedBecauseNoRelevantTopics: boolean;
};

export async function runDeterministicSelection(
  repo: PipelineRepository,
  config: PipelineConfig,
  options: { targetDateKst?: string; referenceDate?: Date; maxTopics?: number } = {},
): Promise<SelectionRunResult> {
  const referenceDate = options.referenceDate ?? new Date();
  const targetDateKst = options.targetDateKst ?? toKstDateString(referenceDate);
  const maxTopics = Math.min(options.maxTopics ?? config.maxDailyTopics, 3);

  const alreadySelectedToday = await repo.countSelectedEpisodesForDate(targetDateKst);
  const remainingSlots = Math.max(0, maxTopics - alreadySelectedToday);

  const advisories = await repo.listCanonicalAdvisories(300);
  const scored: Array<ScoredCandidate & { alreadyHasEpisode: boolean }> = [];

  for (const adv of advisories) {
    const existingEpisode = await repo.getEpisodeByCanonicalId(adv.canonicalId);
    const result = scoreAdvisoryDeterministically(adv, referenceDate);
    scored.push({
      ...result,
      alreadyHasEpisode: existingEpisode !== null,
    });
  }

  scored.sort((a, b) => b.score - a.score);

  const selectedEpisodes: EpisodeRow[] = [];
  for (const candidate of scored) {
    if (selectedEpisodes.length >= remainingSlots) break;
    if (!candidate.eligible || candidate.alreadyHasEpisode) continue;
    if (candidate.score < config.minRelevanceScore) continue;

    const episodeId = buildEpisodeId(targetDateKst, candidate.advisory.canonicalId);
    const { created, episode } = await repo.createEpisodeIfNotExists({
      episodeId,
      canonicalId: candidate.advisory.canonicalId,
      targetDateKst,
      state: 'selected',
      relevanceScore: candidate.score,
      selectionReasons: candidate.reasons,
      advisoryRevision: candidate.advisory.revision,
      advisoryHash: candidate.advisory.contentHash,
      actor: 'deterministic-selector',
    });
    if (created) {
      selectedEpisodes.push(episode);
    }
  }

  return {
    targetDateKst,
    evaluatedCount: advisories.length,
    selectedEpisodes,
    topCandidates: scored.slice(0, 15).map((s) => ({
      canonicalId: s.advisory.canonicalId,
      title: s.advisory.title,
      score: s.score,
      categories: s.advisory.categories,
      eligible: s.eligible,
      skipReason: s.skipReason,
      alreadyHasEpisode: s.alreadyHasEpisode,
    })),
    skippedBecauseNoRelevantTopics:
      alreadySelectedToday === 0 && selectedEpisodes.length === 0,
  };
}
