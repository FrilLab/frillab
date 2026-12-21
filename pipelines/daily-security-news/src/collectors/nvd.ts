import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry } from '../lib/http.ts';
import { normalizeIsoDate, nowIso, subtractDaysIso } from '../lib/time.ts';
import type { RawAdvisoryInput, SeverityLevel } from '../types.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

type NvdApiResponse = {
  totalResults?: number;
  resultsPerPage?: number;
  startIndex?: number;
  vulnerabilities?: Array<{
    cve: {
      id: string;
      published?: string;
      lastModified?: string;
      vulnStatus?: string;
      descriptions?: Array<{ lang: string; value: string }>;
      references?: Array<{ url?: string }>;
      metrics?: {
        cvssMetricV31?: Array<{
          cvssData?: { baseScore?: number; baseSeverity?: string };
        }>;
        cvssMetricV40?: Array<{
          cvssData?: { baseScore?: number; baseSeverity?: string };
        }>;
      };
      configurations?: Array<{
        nodes?: Array<{
          cpeMatch?: Array<{
            criteria?: string;
            versionStartIncluding?: string;
            versionEndExcluding?: string;
            versionEndIncluding?: string;
            vulnerable?: boolean;
          }>;
        }>;
      }>;
    };
  }>;
};

function mapSeverity(raw?: string): SeverityLevel {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'CRITICAL') return 'CRITICAL';
  if (upper === 'HIGH') return 'HIGH';
  if (upper === 'MEDIUM') return 'MEDIUM';
  if (upper === 'LOW') return 'LOW';
  return 'UNKNOWN';
}

export async function collectNvd(ctx: CollectorContext): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources.nvd;
  const maxPages = Math.min(cfg.maxPagesPerRun, ctx.config.collectorMaxPagesPerSource);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (ctx.config.nvdApiKey) {
    headers.apiKey = ctx.config.nvdApiKey;
  }

  const endDate = nowIso();
  const startDate =
    ctx.cursor?.lastModifiedAt ?? subtractDaysIso(cfg.lookbackDaysInitial);

  const advisories: RawAdvisoryInput[] = [];
  let latestModifiedAt: string | null = ctx.cursor?.lastModifiedAt ?? null;
  let startIndex = 0;
  const collectedAt = nowIso();

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      lastModStartDate: startDate,
      lastModEndDate: endDate,
      resultsPerPage: String(cfg.resultsPerPage),
      startIndex: String(startIndex),
    });

    const res = await fetchWithRetry(`${cfg.endpoint}?${params.toString()}`, {
      headers,
      fetchImpl: ctx.fetchImpl,
    });
    if (!res.ok) {
      throw new Error(`NVD API returned HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    }

    const payload = JSON.parse(res.text) as NvdApiResponse;
    const vulns = payload.vulnerabilities ?? [];
    for (const entry of vulns) {
      const cve = entry.cve;
      const enDesc =
        cve.descriptions?.find((d) => d.lang === 'en')?.value ??
        cve.descriptions?.[0]?.value ??
        cve.id;

      const metric =
        cve.metrics?.cvssMetricV40?.[0]?.cvssData ??
        cve.metrics?.cvssMetricV31?.[0]?.cvssData;

      const affectedVersions: string[] = [];
      const fixedVersions: string[] = [];
      for (const config of cve.configurations ?? []) {
        for (const node of config.nodes ?? []) {
          for (const match of node.cpeMatch ?? []) {
            if (!match.vulnerable || !match.criteria) continue;
            const parts = match.criteria.split(':');
            const product = parts[4] || parts[3] || 'software';
            if (match.versionEndExcluding) {
              affectedVersions.push(
                `${product} ${match.versionStartIncluding ? `>= ${match.versionStartIncluding}, ` : ''}< ${match.versionEndExcluding}`,
              );
              fixedVersions.push(`${product} >= ${match.versionEndExcluding}`);
            } else if (match.versionEndIncluding) {
              affectedVersions.push(`${product} <= ${match.versionEndIncluding}`);
            }
          }
        }
      }

      const modifiedAt = normalizeIsoDate(cve.lastModified ?? cve.published);
      if (modifiedAt && (!latestModifiedAt || modifiedAt > latestModifiedAt)) {
        latestModifiedAt = modifiedAt;
      }

      const vulnStatus = (cve.vulnStatus ?? '').toUpperCase();
      const status = vulnStatus.includes('REJECT') ? 'withdrawn' : 'active';

      advisories.push({
        sourceId: 'nvd',
        externalId: cve.id.toUpperCase(),
        trustTier: 'aggregator',
        title: `${cve.id.toUpperCase()}: ${enDesc.slice(0, 120)}`,
        summary: enDesc.slice(0, 4000),
        url: `https://nvd.nist.gov/vuln/detail/${cve.id.toUpperCase()}`,
        severity: mapSeverity(metric?.baseSeverity),
        cvssScore: typeof metric?.baseScore === 'number' ? metric.baseScore : null,
        status,
        affectedPackages: [],
        affectedVersions: Array.from(new Set(affectedVersions)).slice(0, 12),
        fixedVersions: Array.from(new Set(fixedVersions)).slice(0, 12),
        references: (cve.references ?? [])
          .map((r) => r.url)
          .filter((u): u is string => Boolean(u && u.startsWith('https://'))),
        aliases: [cve.id.toUpperCase()],
        publishedAt: normalizeIsoDate(cve.published),
        modifiedAt,
        collectedAt,
        rawPayload: cve,
      });
    }

    const totalResults = payload.totalResults ?? vulns.length;
    startIndex += vulns.length;
    if (vulns.length === 0 || startIndex >= totalResults) break;
  }

  return {
    sourceId: 'nvd',
    advisories,
    nextCursor: latestModifiedAt,
    latestModifiedAt,
  };
}
