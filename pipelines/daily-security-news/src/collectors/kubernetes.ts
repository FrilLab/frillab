import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry } from '../lib/http.ts';
import { normalizeIsoDate, nowIso } from '../lib/time.ts';
import type { RawAdvisoryInput } from '../types.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

type K8sFeed = {
  items?: Array<{
    id?: string;
    url?: string;
    external_url?: string;
    title?: string;
    content_text?: string;
    summary?: string;
    date_published?: string;
  }>;
};

export async function collectKubernetesCve(
  ctx: CollectorContext,
): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources.kubernetes_cve;
  const res = await fetchWithRetry(cfg.endpoint, {
    headers: { Accept: 'application/json' },
    fetchImpl: ctx.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(`Kubernetes CVE feed returned HTTP ${res.status}`);
  }
  const feed = JSON.parse(res.text) as K8sFeed;
  const collectedAt = nowIso();
  let latestModifiedAt: string | null = ctx.cursor?.lastModifiedAt ?? null;
  const advisories: RawAdvisoryInput[] = [];

  for (const item of (feed.items ?? []).slice(0, 20)) {
    const publishedAt = normalizeIsoDate(item.date_published);
    if (ctx.cursor?.lastModifiedAt && publishedAt && publishedAt < ctx.cursor.lastModifiedAt) {
      continue;
    }
    if (publishedAt && (!latestModifiedAt || publishedAt > latestModifiedAt)) {
      latestModifiedAt = publishedAt;
    }

    const id = (item.id || '').toUpperCase();
    if (!id) continue;
    const url = item.external_url || item.url || cfg.endpoint;

    advisories.push({
      sourceId: 'kubernetes_cve',
      externalId: id,
      trustTier: 'vendor',
      title: (item.title || id).trim(),
      summary: (item.content_text || item.summary || item.title || '').trim().slice(0, 4000),
      url,
      severity: 'HIGH',
      cvssScore: null,
      status: 'active',
      affectedPackages: [{ ecosystem: 'Kubernetes', name: 'kubernetes' }],
      affectedVersions: [],
      fixedVersions: [],
      references: [url],
      aliases: [id],
      publishedAt,
      modifiedAt: publishedAt,
      collectedAt,
      rawPayload: item,
    });
  }

  return {
    sourceId: 'kubernetes_cve',
    advisories,
    nextCursor: latestModifiedAt,
    latestModifiedAt,
  };
}
