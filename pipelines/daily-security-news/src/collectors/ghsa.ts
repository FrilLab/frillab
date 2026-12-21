import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry, parseLinkNextHeader } from '../lib/http.ts';
import { normalizeIsoDate, nowIso } from '../lib/time.ts';
import type { AffectedPackage, RawAdvisoryInput, SeverityLevel } from '../types.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

type GhsaApiItem = {
  ghsa_id: string;
  cve_id?: string | null;
  html_url?: string;
  summary?: string;
  description?: string;
  severity?: string;
  cvss?: { score?: number | null } | null;
  withdrawn_at?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  references?: string[];
  identifiers?: Array<{ type?: string; value?: string }>;
  vulnerabilities?: Array<{
    package?: { ecosystem?: string; name?: string } | null;
    vulnerable_version_range?: string | null;
    first_patched_version?: string | null;
  }>;
};

function mapSeverity(raw?: string): SeverityLevel {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL') return 'CRITICAL';
  if (upper === 'HIGH') return 'HIGH';
  if (upper === 'MODERATE' || upper === 'MEDIUM') return 'MEDIUM';
  if (upper === 'LOW') return 'LOW';
  return 'UNKNOWN';
}

export async function collectGhsa(ctx: CollectorContext): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources.ghsa;
  const maxPages = Math.min(cfg.maxPagesPerRun, ctx.config.collectorMaxPagesPerSource);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (ctx.config.githubToken) {
    headers.Authorization = `Bearer ${ctx.config.githubToken}`;
  }

  const params = new URLSearchParams({
    type: 'reviewed',
    per_page: String(cfg.perPage),
    sort: 'updated',
    direction: 'desc',
  });
  if (ctx.cursor?.lastModifiedAt) {
    params.set('modified', `>=${ctx.cursor.lastModifiedAt.slice(0, 10)}`);
  }

  let nextUrl: string | null = `${cfg.endpoint}?${params.toString()}`;
  const advisories: RawAdvisoryInput[] = [];
  let latestModifiedAt: string | null = ctx.cursor?.lastModifiedAt ?? null;
  const collectedAt = nowIso();

  for (let page = 0; page < maxPages && nextUrl; page++) {
    const res = await fetchWithRetry(nextUrl, {
      headers,
      fetchImpl: ctx.fetchImpl,
    });
    if (!res.ok) {
      throw new Error(`GHSA API returned HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    }
    const items = JSON.parse(res.text) as GhsaApiItem[];
    for (const item of items) {
      const affectedPackages: AffectedPackage[] = [];
      const affectedVersions: string[] = [];
      const fixedVersions: string[] = [];
      for (const v of item.vulnerabilities ?? []) {
        const eco = v.package?.ecosystem ?? 'unknown';
        const name = v.package?.name ?? 'unknown';
        affectedPackages.push({
          ecosystem: eco,
          name,
          vulnerableRange: v.vulnerable_version_range ?? undefined,
          patchedVersion: v.first_patched_version ?? undefined,
        });
        if (v.vulnerable_version_range) {
          affectedVersions.push(`${name}: ${v.vulnerable_version_range}`);
        }
        if (v.first_patched_version) {
          fixedVersions.push(`${name} >= ${v.first_patched_version}`);
        }
      }

      const aliases = new Set<string>([item.ghsa_id.toUpperCase()]);
      if (item.cve_id) aliases.add(item.cve_id.toUpperCase());
      for (const ident of item.identifiers ?? []) {
        if (ident.value) aliases.add(ident.value.toUpperCase());
      }

      const publishedAt = normalizeIsoDate(item.published_at);
      const modifiedAt = normalizeIsoDate(item.updated_at ?? item.published_at);
      if (modifiedAt && (!latestModifiedAt || modifiedAt > latestModifiedAt)) {
        latestModifiedAt = modifiedAt;
      }

      advisories.push({
        sourceId: 'ghsa',
        externalId: item.ghsa_id.toUpperCase(),
        trustTier: 'aggregator_verified',
        title: (item.summary || item.ghsa_id).trim(),
        summary: (item.description || item.summary || '').trim().slice(0, 4000),
        url: item.html_url || `https://github.com/advisories/${item.ghsa_id}`,
        severity: mapSeverity(item.severity),
        cvssScore: typeof item.cvss?.score === 'number' ? item.cvss.score : null,
        status: item.withdrawn_at ? 'withdrawn' : 'active',
        affectedPackages,
        affectedVersions: Array.from(new Set(affectedVersions)),
        fixedVersions: Array.from(new Set(fixedVersions)),
        references: (item.references ?? []).filter((r) => r.startsWith('https://')),
        aliases: Array.from(aliases),
        publishedAt,
        modifiedAt,
        collectedAt,
        rawPayload: item,
      });
    }
    nextUrl = parseLinkNextHeader(res.headers.get('link'));
  }

  return {
    sourceId: 'ghsa',
    advisories,
    nextCursor: latestModifiedAt,
    latestModifiedAt,
  };
}
