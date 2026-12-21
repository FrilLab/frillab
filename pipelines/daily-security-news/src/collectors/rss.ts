import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry } from '../lib/http.ts';
import { normalizeIsoDate, nowIso } from '../lib/time.ts';
import { parseRssOrAtomFeed } from '../lib/xml.ts';
import type { RawAdvisoryInput, SeverityLevel } from '../types.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

const CVE_PATTERN = /\bCVE-\d{4}-\d{4,7}\b/gi;
const GHSA_PATTERN = /\bGHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}\b/gi;

function inferSeverityFromText(text: string): SeverityLevel {
  const lower = text.toLowerCase();
  if (lower.includes('critical')) return 'CRITICAL';
  if (/\bhigh\b/.test(lower)) return 'HIGH';
  if (/\bmedium\b|\bmoderate\b/.test(lower)) return 'MEDIUM';
  if (/\blow\b/.test(lower)) return 'LOW';
  return 'UNKNOWN';
}

function extractIdentifiers(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.match(CVE_PATTERN) ?? []) found.add(m.toUpperCase());
  for (const m of text.match(GHSA_PATTERN) ?? []) found.add(m.toUpperCase());
  return Array.from(found);
}

function extractNodeFixedVersions(title: string): string[] {
  const matches = title.match(/Node\.js\s+v?\d+\.\d+\.\d+/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim())));
}

export async function collectVendorRss(
  sourceId: 'nodejs_rss' | 'spring_rss',
  ctx: CollectorContext,
): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources[sourceId];
  const res = await fetchWithRetry(cfg.endpoint, {
    headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    fetchImpl: ctx.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(`${sourceId} feed returned HTTP ${res.status}`);
  }

  const entries = parseRssOrAtomFeed(res.text).slice(0, 20);
  const collectedAt = nowIso();
  let latestModifiedAt: string | null = ctx.cursor?.lastModifiedAt ?? null;
  const advisories: RawAdvisoryInput[] = [];

  for (const entry of entries) {
    const publishedAt = normalizeIsoDate(entry.publishedAt);
    const modifiedAt = normalizeIsoDate(entry.updatedAt ?? entry.publishedAt);
    if (ctx.cursor?.lastModifiedAt && modifiedAt && modifiedAt < ctx.cursor.lastModifiedAt) {
      continue;
    }
    if (modifiedAt && (!latestModifiedAt || modifiedAt > latestModifiedAt)) {
      latestModifiedAt = modifiedAt;
    }

    const titleOrLinkIds = extractIdentifiers(`${entry.link} ${entry.title}`);
    const bodyIds = extractIdentifiers(entry.summary);
    const slug = entry.link.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9._-]+/g, '-');
    const releaseFallbackId = `${sourceId.toUpperCase()}-${slug.slice(-64)}`;

    // Keep distinct CVEs in multi-CVE release roundups separate.
    // Only bind a CVE alias when this entry clearly represents a single primary CVE.
    let externalId: string;
    let aliases: string[];
    if (titleOrLinkIds.length === 1) {
      externalId = titleOrLinkIds[0]!;
      aliases = [externalId];
    } else if (titleOrLinkIds.length === 0 && bodyIds.length === 1) {
      externalId = bodyIds[0]!;
      aliases = [externalId];
    } else {
      externalId = releaseFallbackId;
      aliases = [externalId];
    }
    const fixedVersions =
      sourceId === 'nodejs_rss' ? extractNodeFixedVersions(entry.title) : [];

    advisories.push({
      sourceId,
      externalId,
      trustTier: 'vendor',
      title: entry.title,
      summary: entry.summary.slice(0, 4000),
      url: entry.link,
      severity: inferSeverityFromText(`${entry.title} ${entry.summary}`),
      cvssScore: null,
      status: /withdrawn|retracted/i.test(entry.title) ? 'withdrawn' : 'active',
      affectedPackages: [
        {
          ecosystem: sourceId === 'nodejs_rss' ? 'Node.js' : 'Maven',
          name: sourceId === 'nodejs_rss' ? 'node' : 'spring',
        },
      ],
      affectedVersions: [],
      fixedVersions,
      references: [entry.link],
      aliases,
      publishedAt,
      modifiedAt,
      collectedAt,
      rawPayload: entry,
    });
  }

  return {
    sourceId,
    advisories,
    nextCursor: latestModifiedAt,
    latestModifiedAt,
  };
}
