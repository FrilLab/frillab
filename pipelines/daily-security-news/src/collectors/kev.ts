import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry } from '../lib/http.ts';
import { normalizeIsoDate } from '../lib/time.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

type KevCatalog = {
  dateReleased?: string;
  vulnerabilities?: Array<{
    cveID?: string;
    dateAdded?: string;
    dueDate?: string;
  }>;
};

export async function collectCisaKev(ctx: CollectorContext): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources.cisa_kev;
  const res = await fetchWithRetry(cfg.endpoint, {
    headers: { Accept: 'application/json' },
    fetchImpl: ctx.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(`CISA KEV feed returned HTTP ${res.status}`);
  }
  const catalog = JSON.parse(res.text) as KevCatalog;
  const releasedAt = normalizeIsoDate(catalog.dateReleased);

  const kevEntries = (catalog.vulnerabilities ?? [])
    .filter((v): v is { cveID: string; dueDate?: string } => Boolean(v.cveID))
    .map((v) => ({
      cveId: v.cveID.toUpperCase(),
      dueDate: v.dueDate ?? null,
      url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
    }));

  return {
    sourceId: 'cisa_kev',
    advisories: [],
    nextCursor: releasedAt,
    latestModifiedAt: releasedAt,
    kevEntries,
  };
}
