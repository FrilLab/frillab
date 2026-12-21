import { SOURCES_CONFIG } from '../config.ts';
import { fetchWithRetry } from '../lib/http.ts';
import { normalizeIsoDate, nowIso, subtractDaysIso } from '../lib/time.ts';
import type { AffectedPackage, RawAdvisoryInput, SeverityLevel } from '../types.ts';
import type { CollectorContext, CollectorOutput } from './types.ts';

type OsvVuln = {
  id: string;
  summary?: string;
  details?: string;
  aliases?: string[];
  modified?: string;
  published?: string;
  withdrawn?: string;
  database_specific?: { severity?: string };
  references?: Array<{ type?: string; url?: string }>;
  affected?: Array<{
    package?: { ecosystem?: string; name?: string };
    ranges?: Array<{
      type?: string;
      events?: Array<{ introduced?: string; fixed?: string }>;
    }>;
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

export async function collectOsv(ctx: CollectorContext): Promise<CollectorOutput> {
  const cfg = SOURCES_CONFIG.sources.osv;
  const cutoffIso = ctx.cursor?.lastModifiedAt ?? subtractDaysIso(30);
  const advisories: RawAdvisoryInput[] = [];
  let latestModifiedAt: string | null = ctx.cursor?.lastModifiedAt ?? null;
  const collectedAt = nowIso();
  const seenIds = new Set<string>();

  for (const pkg of cfg.watchlist) {
    let pageToken: string | undefined;
    const maxPagesPerPackage = 10;

    for (let page = 0; page < maxPagesPerPackage; page++) {
      const requestBody: Record<string, unknown> = {
        package: { name: pkg.name, ecosystem: pkg.ecosystem },
      };
      if (pageToken) {
        requestBody.page_token = pageToken;
      }

      const res = await fetchWithRetry(cfg.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        fetchImpl: ctx.fetchImpl,
      });
      if (!res.ok) {
        throw new Error(
          `OSV API query failed for ${pkg.ecosystem}:${pkg.name} (HTTP ${res.status}); aborting without advancing watermark.`,
        );
      }

      const payload = JSON.parse(res.text) as {
        vulns?: OsvVuln[];
        next_page_token?: string;
      };
      const recentVulns = (payload.vulns ?? []).filter((v) => {
        const mod = normalizeIsoDate(v.modified ?? v.published);
        return !mod || mod >= cutoffIso;
      });

      for (const v of recentVulns) {
        const upperId = v.id.toUpperCase();
        if (seenIds.has(upperId)) continue;
        seenIds.add(upperId);

        const affectedPackages: AffectedPackage[] = [];
        const affectedVersions: string[] = [];
        const fixedVersions: string[] = [];

        for (const aff of v.affected ?? []) {
          const name = aff.package?.name ?? pkg.name;
          const eco = aff.package?.ecosystem ?? pkg.ecosystem;
          const fixes: string[] = [];
          const intros: string[] = [];
          for (const range of aff.ranges ?? []) {
            for (const ev of range.events ?? []) {
              if (ev.introduced) intros.push(ev.introduced);
              if (ev.fixed) fixes.push(ev.fixed);
            }
          }
          affectedPackages.push({
            ecosystem: eco,
            name,
            vulnerableRange: intros.length ? `>= ${intros.join(', ')}` : undefined,
            patchedVersion: fixes[0],
          });
          if (intros.length || fixes.length) {
            affectedVersions.push(
              `${name}: ${intros.length ? `>= ${intros[0]}` : ''}${fixes.length ? ` < ${fixes[0]}` : ''}`.trim(),
            );
          }
          for (const f of fixes) {
            fixedVersions.push(`${name} >= ${f}`);
          }
        }

        const aliases = new Set<string>([upperId]);
        for (const a of v.aliases ?? []) aliases.add(a.toUpperCase());

        const modifiedAt = normalizeIsoDate(v.modified ?? v.published);
        if (modifiedAt && (!latestModifiedAt || modifiedAt > latestModifiedAt)) {
          latestModifiedAt = modifiedAt;
        }

        advisories.push({
          sourceId: 'osv',
          externalId: upperId,
          trustTier: 'aggregator_verified',
          title: (v.summary || `${pkg.name} vulnerability (${upperId})`).trim(),
          summary: (v.details || v.summary || '').trim().slice(0, 4000),
          url: `https://osv.dev/vulnerability/${v.id}`,
          severity: mapSeverity(v.database_specific?.severity),
          cvssScore: null,
          status: v.withdrawn ? 'withdrawn' : 'active',
          affectedPackages,
          affectedVersions: Array.from(new Set(affectedVersions)).slice(0, 10),
          fixedVersions: Array.from(new Set(fixedVersions)).slice(0, 10),
          references: (v.references ?? [])
            .map((r) => r.url)
            .filter((u): u is string => Boolean(u && u.startsWith('https://'))),
          aliases: Array.from(aliases),
          publishedAt: normalizeIsoDate(v.published),
          modifiedAt,
          collectedAt,
          rawPayload: v,
        });
      }

      pageToken = payload.next_page_token || undefined;
      if (!pageToken) break;
      if (page === maxPagesPerPackage - 1) {
        throw new Error(
          `OSV pagination for ${pkg.ecosystem}:${pkg.name} exceeded ${maxPagesPerPackage} pages; aborting without advancing watermark.`,
        );
      }
    }
  }

  return {
    sourceId: 'osv',
    advisories,
    nextCursor: latestModifiedAt,
    latestModifiedAt,
  };
}
