import { SOURCES_CONFIG } from '../config.ts';
import type { PipelineRepository } from '../db/repository.ts';
import { sha256Hex, stableStringify } from '../lib/hash.ts';
import type {
  AdvisoryStatus,
  CanonicalAdvisory,
  RawAdvisoryInput,
  SeverityLevel,
  TechCategory,
  TrustTier,
} from '../types.ts';

const TRUST_RANK: Record<TrustTier, number> = {
  vendor: 4,
  aggregator_verified: 3,
  aggregator: 2,
  enrichment: 1,
};

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  UNKNOWN: 0,
};

export function normalizeAlias(alias: string): string {
  return alias.trim().toUpperCase();
}

export function choosePreferredCanonicalId(aliases: string[]): string {
  const normalized = Array.from(new Set(aliases.map(normalizeAlias).filter(Boolean)));
  const cve = normalized.find((a) => /^CVE-\d{4}-\d{4,7}$/.test(a));
  if (cve) return cve;
  const ghsa = normalized.find((a) => /^GHSA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(a));
  if (ghsa) return ghsa;
  const osv = normalized.find((a) => /^(PYSEC|GO|RUSTSEC|OSV)-/.test(a));
  if (osv) return osv;
  return normalized[0] ?? 'ADVISORY-UNKNOWN';
}

export function classifyCategories(raws: RawAdvisoryInput[]): TechCategory[] {
  const haystack = raws
    .map((r) =>
      [
        r.sourceId,
        r.title,
        r.summary,
        ...r.affectedPackages.map((p) => `${p.ecosystem} ${p.name}`),
      ].join(' '),
    )
    .join(' ')
    .toLowerCase();

  const matched = new Set<TechCategory>();
  for (const raw of raws) {
    if (raw.sourceId === 'nodejs_rss') matched.add('nodejs_npm');
    if (raw.sourceId === 'spring_rss') matched.add('java_spring');
    if (raw.sourceId === 'kubernetes_cve') matched.add('docker_cloud');
  }

  for (const cat of SOURCES_CONFIG.categories) {
    for (const kw of cat.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, 'i');
      if (regex.test(haystack)) {
        matched.add(cat.id);
        break;
      }
    }
  }
  return Array.from(matched);
}

export function detectSourceConflicts(raws: RawAdvisoryInput[]): string[] {
  if (raws.length < 2) return [];
  const notes: string[] = [];

  const severities = new Map<string, SeverityLevel>();
  for (const r of raws) {
    if (r.severity !== 'UNKNOWN') severities.set(r.sourceId, r.severity);
  }
  const uniqueSevs = Array.from(new Set(severities.values()));
  if (uniqueSevs.length > 1) {
    const ranks = uniqueSevs.map((s) => SEVERITY_RANK[s]);
    const spread = Math.max(...ranks) - Math.min(...ranks);
    if (spread >= 2) {
      const desc = Array.from(severities.entries())
        .map(([src, sev]) => `${src}=${sev}`)
        .join(', ');
      notes.push(`Severity disagreement across sources: ${desc}`);
    }
  }

  const statuses = new Set(raws.map((r) => r.status));
  if (statuses.has('withdrawn') && statuses.has('active')) {
    notes.push('Status disagreement: at least one source marked advisory withdrawn while another shows active.');
  }

  const vendorWithFix = raws.find(
    (r) => r.trustTier === 'vendor' && r.fixedVersions.length > 0,
  );
  const aggregatorWithFix = raws.find(
    (r) => r.trustTier !== 'vendor' && r.fixedVersions.length > 0,
  );
  if (vendorWithFix && aggregatorWithFix) {
    const vSet = new Set(vendorWithFix.fixedVersions.map((x) => x.toLowerCase()));
    const overlaps = aggregatorWithFix.fixedVersions.some((x) =>
      vSet.has(x.toLowerCase()),
    );
    if (!overlaps) {
      notes.push(
        `Fixed version formatting/value mismatch between vendor (${vendorWithFix.sourceId}) and ${aggregatorWithFix.sourceId}; prefer vendor remediation and verify manually.`,
      );
    }
  }

  return notes;
}

export async function ingestNormalizedAdvisory(
  repo: PipelineRepository,
  raw: RawAdvisoryInput,
): Promise<{
  advisory: CanonicalAdvisory;
  isNewRaw: boolean;
  canonicalUpdated: boolean;
}> {
  const aliases = Array.from(
    new Set([raw.externalId, ...raw.aliases].map(normalizeAlias).filter(Boolean)),
  );
  const matchedCanonicalIds = await repo.findCanonicalIdsByAliases(aliases);
  const canonicalId = choosePreferredCanonicalId([
    ...matchedCanonicalIds,
    ...aliases,
  ]);

  // Preserve metadata from all existing canonical records that are being consolidated
  const existingCanonicals: CanonicalAdvisory[] = [];
  for (const id of Array.from(new Set([canonicalId, ...matchedCanonicalIds]))) {
    const found = await repo.getCanonicalAdvisory(id);
    if (found) existingCanonicals.push(found);
  }
  const existingCanonical =
    existingCanonicals.find((c) => c.canonicalId === canonicalId) ??
    existingCanonicals[0] ??
    null;

  const rawHash = await sha256Hex(
    stableStringify({
      title: raw.title,
      summary: raw.summary,
      severity: raw.severity,
      cvssScore: raw.cvssScore ?? null,
      status: raw.status,
      affectedVersions: raw.affectedVersions,
      fixedVersions: raw.fixedVersions,
      aliases,
      modifiedAt: raw.modifiedAt,
    }),
  );

  // Ensure the winning canonical row exists before re-pointing FKs from merged losers
  if (
    matchedCanonicalIds.some((id) => id !== canonicalId) &&
    !(await repo.getCanonicalAdvisory(canonicalId))
  ) {
    await repo.upsertCanonicalAdvisory({
      canonicalId,
      primarySourceId: raw.sourceId,
      title: raw.title,
      summary: raw.summary,
      primaryUrl: raw.url,
      severity: raw.severity,
      cvssScore: raw.cvssScore ?? null,
      isKev: existingCanonicals.some((c) => c.isKev),
      kevDueDate: existingCanonicals.find((c) => c.kevDueDate)?.kevDueDate ?? null,
      status: raw.status,
      categories: [],
      affectedProducts: [],
      affectedVersions: raw.affectedVersions,
      fixedVersions: raw.fixedVersions,
      sourceUrls: [],
      aliases,
      conflictFlag: false,
      conflictNotes: [],
      sourceCount: 1,
      revision: 1,
      contentHash: rawHash,
      publishedAt: raw.publishedAt,
      modifiedAt: raw.modifiedAt,
      firstCollectedAt: raw.collectedAt,
      lastCollectedAt: raw.collectedAt,
    });
  }

  for (const loserId of matchedCanonicalIds) {
    if (loserId !== canonicalId) {
      await repo.mergeCanonicalAdvisory(canonicalId, loserId);
    }
  }

  const { isNew: isNewRaw } = await repo.upsertRawAdvisory(
    canonicalId,
    { ...raw, aliases },
    rawHash,
  );

  const allRaws = await repo.getRawAdvisoriesForCanonical(canonicalId);

  // Sort by trust tier descending (vendor advisories win for product-specific remediation), then recency
  const sortedRaws = [...allRaws].sort((a, b) => {
    const rankDiff = TRUST_RANK[b.trustTier] - TRUST_RANK[a.trustTier];
    if (rankDiff !== 0) return rankDiff;
    return (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');
  });

  const primary = sortedRaws[0] ?? raw;

  // Prefer vendor severity when available, else highest known severity
  const vendorSeverity = sortedRaws.find(
    (r) => r.trustTier === 'vendor' && r.severity !== 'UNKNOWN',
  )?.severity;
  const highestSeverity = sortedRaws
    .map((r) => r.severity)
    .sort((a, b) => SEVERITY_RANK[b] - SEVERITY_RANK[a])[0];
  const severity: SeverityLevel = vendorSeverity ?? highestSeverity ?? 'UNKNOWN';

  const cvssScore =
    sortedRaws.find((r) => typeof r.cvssScore === 'number')?.cvssScore ?? null;

  const allAliases = Array.from(
    new Set(
      [
        canonicalId,
        ...sortedRaws.flatMap((r) => r.aliases),
        ...existingCanonicals.flatMap((c) => c.aliases),
      ].map(normalizeAlias),
    ),
  );

  const affectedProducts = Array.from(
    new Set(
      sortedRaws.flatMap((r) =>
        r.affectedPackages.map((p) => `${p.ecosystem}:${p.name}`),
      ),
    ),
  );

  // Prefer vendor fixed versions first, then verified aggregators
  const vendorFixed = sortedRaws
    .filter((r) => r.trustTier === 'vendor')
    .flatMap((r) => r.fixedVersions);
  const allFixed = Array.from(
    new Set(
      vendorFixed.length > 0
        ? vendorFixed
        : sortedRaws.flatMap((r) => r.fixedVersions),
    ),
  );

  const allAffectedVersions = Array.from(
    new Set(sortedRaws.flatMap((r) => r.affectedVersions)),
  );

  const sourceUrlMap = new Map<
    string,
    { label: string; url: string; trustTier: TrustTier }
  >();
  for (const r of sortedRaws) {
    if (!sourceUrlMap.has(r.url)) {
      sourceUrlMap.set(r.url, {
        label: `${r.sourceId.toUpperCase()} (${r.externalId})`,
        url: r.url,
        trustTier: r.trustTier,
      });
    }
  }
  for (const existing of existingCanonicals) {
    for (const s of existing.sourceUrls) {
      if (!sourceUrlMap.has(s.url)) sourceUrlMap.set(s.url, s);
    }
  }

  const anyWithdrawn = sortedRaws.some((r) => r.status === 'withdrawn');
  const conflictNotes = detectSourceConflicts(sortedRaws);

  const publishedAt =
    sortedRaws
      .map((r) => r.publishedAt)
      .filter((d): d is string => Boolean(d))
      .sort()[0] ?? null;

  const modifiedAt =
    sortedRaws
      .map((r) => r.modifiedAt ?? r.publishedAt)
      .filter((d): d is string => Boolean(d))
      .sort()
      .at(-1) ?? null;

  const categories = classifyCategories(sortedRaws);

  const canonicalHash = await sha256Hex(
    stableStringify({
      title: primary.title,
      summary: primary.summary,
      severity,
      cvssScore,
      anyWithdrawn,
      affectedVersions: allAffectedVersions,
      fixedVersions: allFixed,
      aliases: allAliases,
    }),
  );

  const mergedMultipleCanonicals = matchedCanonicalIds.some(
    (id) => id !== canonicalId,
  );
  const changedFromPrevious =
    mergedMultipleCanonicals ||
    (existingCanonical !== null && existingCanonical.contentHash !== canonicalHash);

  const status: AdvisoryStatus = anyWithdrawn
    ? 'withdrawn'
    : changedFromPrevious
      ? 'updated'
      : 'active';

  const maxExistingRevision = existingCanonicals.reduce(
    (max, c) => Math.max(max, c.revision),
    0,
  );
  const revision =
    maxExistingRevision > 0
      ? changedFromPrevious
        ? maxExistingRevision + 1
        : maxExistingRevision
      : 1;

  const earliestCollectedAt =
    existingCanonicals
      .map((c) => c.firstCollectedAt)
      .filter(Boolean)
      .sort()[0] ?? raw.collectedAt;

  const advisory: CanonicalAdvisory = {
    canonicalId,
    primarySourceId: primary.sourceId,
    title: primary.title,
    summary: primary.summary,
    primaryUrl: primary.url,
    severity,
    cvssScore,
    isKev: existingCanonicals.some((c) => c.isKev),
    kevDueDate: existingCanonicals.find((c) => c.kevDueDate)?.kevDueDate ?? null,
    status,
    categories,
    affectedProducts,
    affectedVersions: allAffectedVersions,
    fixedVersions: allFixed,
    sourceUrls: Array.from(sourceUrlMap.values()),
    aliases: allAliases,
    conflictFlag: conflictNotes.length > 0,
    conflictNotes,
    sourceCount: sortedRaws.length,
    revision,
    contentHash: canonicalHash,
    publishedAt,
    modifiedAt,
    firstCollectedAt: earliestCollectedAt,
    lastCollectedAt: raw.collectedAt,
  };

  await repo.upsertCanonicalAdvisory(advisory);

  return {
    advisory,
    isNewRaw,
    canonicalUpdated: !existingCanonical || changedFromPrevious,
  };
}
