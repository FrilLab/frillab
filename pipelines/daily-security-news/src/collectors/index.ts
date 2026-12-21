import { SOURCES_CONFIG } from '../config.ts';
import type { PipelineRepository } from '../db/repository.ts';
import type { PipelineConfig } from '../types.ts';
import { ingestNormalizedAdvisory } from '../pipeline/normalize.ts';
import { collectGhsa } from './ghsa.ts';
import { collectNvd } from './nvd.ts';
import { collectOsv } from './osv.ts';
import { collectVendorRss } from './rss.ts';
import { collectKubernetesCve } from './kubernetes.ts';
import { collectCisaKev } from './kev.ts';
import type { CollectorOutput } from './types.ts';

export type CollectionRunReport = {
  startedAt: string;
  finishedAt: string;
  sources: Array<{
    sourceId: string;
    status: 'ok' | 'error' | 'skipped';
    fetchedCount: number;
    newRawCount: number;
    updatedCanonicalCount: number;
    withdrawnCount: number;
    conflictsFlagged: number;
    error?: string;
  }>;
  kevMatchedCount: number;
};

export type CollectOptions = {
  sources?: string[];
  fetchImpl?: typeof fetch;
};

export async function runCollection(
  repo: PipelineRepository,
  config: PipelineConfig,
  options: CollectOptions = {},
): Promise<CollectionRunReport> {
  const startedAt = new Date().toISOString();
  const enabledFilter = options.sources ? new Set(options.sources) : null;
  const sourceOrder = [
    'nodejs_rss',
    'spring_rss',
    'kubernetes_cve',
    'ghsa',
    'osv',
    'nvd',
    'cisa_kev',
  ] as const;

  const sourceReports: CollectionRunReport['sources'] = [];
  let kevMatchedCount = 0;

  for (const sourceId of sourceOrder) {
    const cfgEntry = SOURCES_CONFIG.sources[sourceId];
    if (!cfgEntry.enabled || (enabledFilter && !enabledFilter.has(sourceId))) {
      sourceReports.push({
        sourceId,
        status: 'skipped',
        fetchedCount: 0,
        newRawCount: 0,
        updatedCanonicalCount: 0,
        withdrawnCount: 0,
        conflictsFlagged: 0,
      });
      continue;
    }

    const cursor = await repo.getCursor(sourceId);
    try {
      let out: CollectorOutput;
      const ctx = { config, cursor, fetchImpl: options.fetchImpl };
      if (sourceId === 'ghsa') out = await collectGhsa(ctx);
      else if (sourceId === 'nvd') out = await collectNvd(ctx);
      else if (sourceId === 'osv') out = await collectOsv(ctx);
      else if (sourceId === 'nodejs_rss' || sourceId === 'spring_rss')
        out = await collectVendorRss(sourceId, ctx);
      else if (sourceId === 'kubernetes_cve') out = await collectKubernetesCve(ctx);
      else out = await collectCisaKev(ctx);

      let newRawCount = 0;
      let updatedCanonicalCount = 0;
      let withdrawnCount = 0;
      let conflictsFlagged = 0;

      for (const raw of out.advisories) {
        const result = await ingestNormalizedAdvisory(repo, raw);
        if (result.isNewRaw) newRawCount++;
        if (result.canonicalUpdated) updatedCanonicalCount++;
        if (result.advisory.status === 'withdrawn') withdrawnCount++;
        if (result.advisory.conflictFlag) conflictsFlagged++;
      }

      if (out.kevEntries) {
        for (const kev of out.kevEntries) {
          const matched = await repo.markKevOnCanonical(
            kev.cveId,
            kev.dueDate,
            kev.url,
          );
          if (matched) kevMatchedCount++;
        }
      }

      await repo.saveCursorSuccess(
        sourceId,
        out.nextCursor,
        out.latestModifiedAt,
        out.advisories.length,
      );

      sourceReports.push({
        sourceId,
        status: 'ok',
        fetchedCount: out.advisories.length + (out.kevEntries?.length ?? 0),
        newRawCount,
        updatedCanonicalCount,
        withdrawnCount,
        conflictsFlagged,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await repo.saveCursorFailure(sourceId, msg);
      sourceReports.push({
        sourceId,
        status: 'error',
        fetchedCount: 0,
        newRawCount: 0,
        updatedCanonicalCount: 0,
        withdrawnCount: 0,
        conflictsFlagged: 0,
        error: msg,
      });
    }
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    sources: sourceReports,
    kevMatchedCount,
  };
}
