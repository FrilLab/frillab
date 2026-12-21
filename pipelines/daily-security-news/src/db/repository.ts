import type { DbAdapter } from './adapter.ts';
import type {
  AdvisoryStatus,
  CanonicalAdvisory,
  EditorialRecord,
  EpisodeRow,
  EpisodeState,
  RawAdvisoryInput,
  SeverityLevel,
  SourceCursor,
  TechCategory,
  TrustTier,
  VerificationReport,
  YouTubePublishMetadata,
} from '../types.ts';
import { nowIso } from '../lib/time.ts';

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isEpisodeEverPublished(ep: EpisodeRow): boolean {
  return (
    ep.state === 'published' ||
    ep.youtubeVideoId !== null ||
    ep.publishedAt !== null
  );
}

export class PipelineRepository {
  private readonly db: DbAdapter;

  constructor(db: DbAdapter) {
    this.db = db;
  }

  async getCursor(sourceId: string): Promise<SourceCursor | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM source_cursors WHERE source_id = ?',
      [sourceId],
    );
    if (!row) return null;
    return {
      sourceId: String(row.source_id),
      cursorValue: (row.cursor_value as string | null) ?? null,
      lastModifiedAt: (row.last_modified_at as string | null) ?? null,
      lastSuccessAt: (row.last_success_at as string | null) ?? null,
      lastAttemptAt: (row.last_attempt_at as string | null) ?? null,
      lastStatus: String(row.last_status ?? 'idle'),
      lastError: (row.last_error as string | null) ?? null,
      itemsCollectedTotal: Number(row.items_collected_total ?? 0),
    };
  }

  async listCursors(): Promise<SourceCursor[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      'SELECT * FROM source_cursors ORDER BY source_id ASC',
    );
    return rows.map((row) => ({
      sourceId: String(row.source_id),
      cursorValue: (row.cursor_value as string | null) ?? null,
      lastModifiedAt: (row.last_modified_at as string | null) ?? null,
      lastSuccessAt: (row.last_success_at as string | null) ?? null,
      lastAttemptAt: (row.last_attempt_at as string | null) ?? null,
      lastStatus: String(row.last_status ?? 'idle'),
      lastError: (row.last_error as string | null) ?? null,
      itemsCollectedTotal: Number(row.items_collected_total ?? 0),
    }));
  }

  async saveCursorSuccess(
    sourceId: string,
    cursorValue: string | null,
    lastModifiedAt: string | null,
    itemsAdded: number,
  ): Promise<void> {
    const now = nowIso();
    await this.db.run(
      `INSERT INTO source_cursors
        (source_id, cursor_value, last_modified_at, last_success_at, last_attempt_at, last_status, last_error, items_collected_total)
       VALUES (?, ?, ?, ?, ?, 'ok', NULL, ?)
       ON CONFLICT(source_id) DO UPDATE SET
         cursor_value = excluded.cursor_value,
         last_modified_at = COALESCE(excluded.last_modified_at, source_cursors.last_modified_at),
         last_success_at = excluded.last_success_at,
         last_attempt_at = excluded.last_attempt_at,
         last_status = 'ok',
         last_error = NULL,
         items_collected_total = source_cursors.items_collected_total + excluded.items_collected_total`,
      [sourceId, cursorValue, lastModifiedAt, now, now, itemsAdded],
    );
  }

  async saveCursorFailure(sourceId: string, errorMessage: string): Promise<void> {
    const now = nowIso();
    await this.db.run(
      `INSERT INTO source_cursors
        (source_id, last_attempt_at, last_status, last_error)
       VALUES (?, ?, 'error', ?)
       ON CONFLICT(source_id) DO UPDATE SET
         last_attempt_at = excluded.last_attempt_at,
         last_status = 'error',
         last_error = excluded.last_error`,
      [sourceId, now, errorMessage.slice(0, 500)],
    );
  }

  async findCanonicalIdByAliases(aliases: string[]): Promise<string | null> {
    const ids = await this.findCanonicalIdsByAliases(aliases);
    return ids[0] ?? null;
  }

  async findCanonicalIdsByAliases(aliases: string[]): Promise<string[]> {
    if (aliases.length === 0) return [];
    const placeholders = aliases.map(() => '?').join(', ');
    const rows = await this.db.all<{ canonical_id: string }>(
      `SELECT DISTINCT canonical_id FROM advisory_aliases WHERE alias IN (${placeholders})`,
      aliases,
    );
    return rows.map((r) => String(r.canonical_id));
  }

  async mergeCanonicalAdvisory(winnerId: string, loserId: string): Promise<void> {
    if (winnerId === loserId) return;

    const now = nowIso();
    // Move all raw advisories and aliases from loser to winner, and ensure
    // loserId itself resolves to winnerId for future merge-target lookup.
    await this.db.run(
      'UPDATE raw_advisories SET canonical_id = ? WHERE canonical_id = ?',
      [winnerId, loserId],
    );
    await this.db.run(
      'UPDATE advisory_aliases SET canonical_id = ? WHERE canonical_id = ?',
      [winnerId, loserId],
    );
    await this.db.run(
      `INSERT INTO advisory_aliases (alias, canonical_id, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(alias) DO UPDATE SET canonical_id = excluded.canonical_id`,
      [loserId, winnerId, now],
    );

    const winnerEp = await this.getEpisodeByCanonicalId(winnerId);
    const loserEp = await this.getEpisodeByCanonicalId(loserId);

    if (!winnerEp && loserEp) {
      // Transfer existing episode and correction notices to winner canonical ID
      await this.db.run(
        'UPDATE episodes SET canonical_id = ?, updated_at = ? WHERE episode_id = ?',
        [winnerId, now, loserEp.episodeId],
      );
      await this.db.run(
        'UPDATE correction_notices SET canonical_id = ? WHERE canonical_id = ?',
        [winnerId, loserId],
      );
      await this.db.run(
        'DELETE FROM canonical_advisories WHERE canonical_id = ?',
        [loserId],
      );
      return;
    }

    if (winnerEp && loserEp) {
      const winnerPublished = isEpisodeEverPublished(winnerEp);
      const loserPublished = isEpisodeEverPublished(loserEp);

      if (loserPublished && !winnerPublished) {
        // Reassociate the retained published episode with the active winning canonical advisory
        // and drop the unpublished duplicate episode so real future updates track the publication.
        await this.db.run(
          'DELETE FROM episodes WHERE episode_id = ?',
          [winnerEp.episodeId],
        );
        await this.db.run(
          'UPDATE episodes SET canonical_id = ?, updated_at = ? WHERE episode_id = ?',
          [winnerId, now, loserEp.episodeId],
        );
        await this.recordEpisodeEvent(
          loserEp.episodeId,
          loserEp.state,
          loserEp.state,
          'alias-normalizer',
          `Reassociated published episode from ${loserId} to ${winnerId}; removed unpublished duplicate episode ${winnerEp.episodeId}`,
        );
        await this.db.run(
          'UPDATE correction_notices SET canonical_id = ? WHERE canonical_id = ?',
          [winnerId, loserId],
        );
        await this.db.run(
          'DELETE FROM canonical_advisories WHERE canonical_id = ?',
          [loserId],
        );
        return;
      }

      // Otherwise keep winnerEp on winnerId, reject loserEp ONLY if it has never been published,
      // and mark loser canonical as 'merged' (distinct from source 'withdrawn', resolvable via advisory_aliases).
      if (!loserPublished && loserEp.state !== 'rejected') {
        await this.db.run(
          'UPDATE episodes SET state = ?, last_error = ?, updated_at = ? WHERE episode_id = ?',
          [
            'rejected',
            `Duplicate canonical advisory merged into ${winnerId}`,
            now,
            loserEp.episodeId,
          ],
        );
        await this.recordEpisodeEvent(
          loserEp.episodeId,
          loserEp.state,
          'rejected',
          'alias-normalizer',
          `Merged duplicate canonical advisory ${loserId} into ${winnerId}`,
        );
      }
      await this.db.run(
        'UPDATE canonical_advisories SET status = ?, last_collected_at = ? WHERE canonical_id = ?',
        ['merged', now, loserId],
      );
      return;
    }

    // Neither has an episode (or only winner has one): safe to remove orphaned loser canonical
    await this.db.run(
      'UPDATE correction_notices SET canonical_id = ? WHERE canonical_id = ?',
      [winnerId, loserId],
    );
    await this.db.run(
      'DELETE FROM canonical_advisories WHERE canonical_id = ?',
      [loserId],
    );
  }

  async resolveActiveCanonicalAdvisory(
    canonicalId: string,
  ): Promise<CanonicalAdvisory | null> {
    const visited = new Set<string>();
    let currentId = canonicalId;
    while (!visited.has(currentId)) {
      visited.add(currentId);
      const advisory = await this.getCanonicalAdvisory(currentId);
      if (!advisory) return null;
      if (advisory.status !== 'merged') return advisory;
      const targetId = await this.findCanonicalIdByAliases([advisory.canonicalId]);
      if (!targetId || targetId === currentId) return advisory;
      currentId = targetId;
    }
    return null;
  }

  async upsertRawAdvisory(
    canonicalId: string,
    raw: RawAdvisoryInput,
    contentHash: string,
  ): Promise<{ changed: boolean; isNew: boolean }> {
    const existing = await this.db.get<{ content_hash: string }>(
      'SELECT content_hash FROM raw_advisories WHERE source_id = ? AND external_id = ?',
      [raw.sourceId, raw.externalId],
    );

    if (existing && existing.content_hash === contentHash) {
      await this.db.run(
        'UPDATE raw_advisories SET canonical_id = ?, collected_at = ? WHERE source_id = ? AND external_id = ?',
        [canonicalId, raw.collectedAt, raw.sourceId, raw.externalId],
      );
      return { changed: false, isNew: false };
    }

    await this.db.run(
      `INSERT INTO raw_advisories (
        source_id, external_id, canonical_id, trust_tier, title, summary, url,
        severity, cvss_score, status, affected_packages_json, affected_versions_json,
        fixed_versions_json, references_json, aliases_json, published_at, modified_at,
        collected_at, content_hash, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, external_id) DO UPDATE SET
        canonical_id = excluded.canonical_id,
        trust_tier = excluded.trust_tier,
        title = excluded.title,
        summary = excluded.summary,
        url = excluded.url,
        severity = excluded.severity,
        cvss_score = excluded.cvss_score,
        status = excluded.status,
        affected_packages_json = excluded.affected_packages_json,
        affected_versions_json = excluded.affected_versions_json,
        fixed_versions_json = excluded.fixed_versions_json,
        references_json = excluded.references_json,
        aliases_json = excluded.aliases_json,
        published_at = excluded.published_at,
        modified_at = excluded.modified_at,
        collected_at = excluded.collected_at,
        content_hash = excluded.content_hash,
        raw_payload_json = excluded.raw_payload_json`,
      [
        raw.sourceId,
        raw.externalId,
        canonicalId,
        raw.trustTier,
        raw.title,
        raw.summary,
        raw.url,
        raw.severity,
        raw.cvssScore ?? null,
        raw.status,
        JSON.stringify(raw.affectedPackages),
        JSON.stringify(raw.affectedVersions),
        JSON.stringify(raw.fixedVersions),
        JSON.stringify(raw.references),
        JSON.stringify(raw.aliases),
        raw.publishedAt,
        raw.modifiedAt,
        raw.collectedAt,
        contentHash,
        JSON.stringify(raw.rawPayload).slice(0, 60_000),
      ],
    );

    return { changed: true, isNew: !existing };
  }

  async getRawAdvisoriesForCanonical(canonicalId: string): Promise<RawAdvisoryInput[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      'SELECT * FROM raw_advisories WHERE canonical_id = ? ORDER BY source_id ASC',
      [canonicalId],
    );
    return rows.map((row) => ({
      sourceId: String(row.source_id),
      externalId: String(row.external_id),
      trustTier: String(row.trust_tier) as TrustTier,
      title: String(row.title),
      summary: String(row.summary),
      url: String(row.url),
      severity: String(row.severity ?? 'UNKNOWN') as SeverityLevel,
      cvssScore: typeof row.cvss_score === 'number' ? row.cvss_score : null,
      status: String(row.status ?? 'active') as AdvisoryStatus,
      affectedPackages: parseJson(row.affected_packages_json, []),
      affectedVersions: parseJson(row.affected_versions_json, []),
      fixedVersions: parseJson(row.fixed_versions_json, []),
      references: parseJson(row.references_json, []),
      aliases: parseJson(row.aliases_json, []),
      publishedAt: (row.published_at as string | null) ?? null,
      modifiedAt: (row.modified_at as string | null) ?? null,
      collectedAt: String(row.collected_at),
      rawPayload: parseJson(row.raw_payload_json, {}),
    }));
  }

  async getCanonicalAdvisory(canonicalId: string): Promise<CanonicalAdvisory | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM canonical_advisories WHERE canonical_id = ?',
      [canonicalId],
    );
    return row ? this.mapCanonicalRow(row) : null;
  }

  async listCanonicalAdvisories(limit = 200): Promise<CanonicalAdvisory[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      'SELECT * FROM canonical_advisories ORDER BY COALESCE(modified_at, published_at, last_collected_at) DESC LIMIT ?',
      [limit],
    );
    return rows.map((row) => this.mapCanonicalRow(row));
  }

  async upsertCanonicalAdvisory(advisory: CanonicalAdvisory): Promise<void> {
    await this.db.run(
      `INSERT INTO canonical_advisories (
        canonical_id, primary_source_id, title, summary, primary_url, severity,
        cvss_score, is_kev, kev_due_date, status, categories_json,
        affected_products_json, affected_versions_json, fixed_versions_json,
        source_urls_json, aliases_json, conflict_flag, conflict_notes_json,
        source_count, revision, content_hash, published_at, modified_at,
        first_collected_at, last_collected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(canonical_id) DO UPDATE SET
        primary_source_id = excluded.primary_source_id,
        title = excluded.title,
        summary = excluded.summary,
        primary_url = excluded.primary_url,
        severity = excluded.severity,
        cvss_score = excluded.cvss_score,
        is_kev = excluded.is_kev,
        kev_due_date = excluded.kev_due_date,
        status = excluded.status,
        categories_json = excluded.categories_json,
        affected_products_json = excluded.affected_products_json,
        affected_versions_json = excluded.affected_versions_json,
        fixed_versions_json = excluded.fixed_versions_json,
        source_urls_json = excluded.source_urls_json,
        aliases_json = excluded.aliases_json,
        conflict_flag = excluded.conflict_flag,
        conflict_notes_json = excluded.conflict_notes_json,
        source_count = excluded.source_count,
        revision = excluded.revision,
        content_hash = excluded.content_hash,
        published_at = COALESCE(excluded.published_at, canonical_advisories.published_at),
        modified_at = COALESCE(excluded.modified_at, canonical_advisories.modified_at),
        last_collected_at = excluded.last_collected_at`,
      [
        advisory.canonicalId,
        advisory.primarySourceId,
        advisory.title,
        advisory.summary,
        advisory.primaryUrl,
        advisory.severity,
        advisory.cvssScore,
        advisory.isKev ? 1 : 0,
        advisory.kevDueDate,
        advisory.status,
        JSON.stringify(advisory.categories),
        JSON.stringify(advisory.affectedProducts),
        JSON.stringify(advisory.affectedVersions),
        JSON.stringify(advisory.fixedVersions),
        JSON.stringify(advisory.sourceUrls),
        JSON.stringify(advisory.aliases),
        advisory.conflictFlag ? 1 : 0,
        JSON.stringify(advisory.conflictNotes),
        advisory.sourceCount,
        advisory.revision,
        advisory.contentHash,
        advisory.publishedAt,
        advisory.modifiedAt,
        advisory.firstCollectedAt,
        advisory.lastCollectedAt,
      ],
    );

    const now = nowIso();
    for (const alias of advisory.aliases) {
      await this.db.run(
        `INSERT INTO advisory_aliases (alias, canonical_id, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(alias) DO UPDATE SET canonical_id = excluded.canonical_id`,
        [alias, advisory.canonicalId, now],
      );
    }
  }

  async markKevOnCanonical(
    cveId: string,
    dueDate: string | null,
    kevUrl: string,
  ): Promise<boolean> {
    const canonicalId =
      (await this.findCanonicalIdByAliases([cveId.toUpperCase()])) ??
      cveId.toUpperCase();
    const existing = await this.getCanonicalAdvisory(canonicalId);
    if (!existing) return false;
    const hasKevSource = existing.sourceUrls.some((s) => s.url === kevUrl);
    const updatedSources = hasKevSource
      ? existing.sourceUrls
      : [
          ...existing.sourceUrls,
          { label: 'CISA KEV Catalog', url: kevUrl, trustTier: 'enrichment' as const },
        ];
    await this.db.run(
      `UPDATE canonical_advisories
       SET is_kev = 1, kev_due_date = ?, source_urls_json = ?
       WHERE canonical_id = ?`,
      [dueDate, JSON.stringify(updatedSources), canonicalId],
    );
    return true;
  }

  async getEpisode(episodeId: string): Promise<EpisodeRow | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM episodes WHERE episode_id = ?',
      [episodeId],
    );
    return row ? this.mapEpisodeRow(row) : null;
  }

  async getEpisodeByCanonicalId(canonicalId: string): Promise<EpisodeRow | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM episodes WHERE canonical_id = ?',
      [canonicalId],
    );
    return row ? this.mapEpisodeRow(row) : null;
  }

  async getEpisodeByYouTubeVideoId(videoId: string): Promise<EpisodeRow | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM episodes WHERE youtube_video_id = ?',
      [videoId],
    );
    return row ? this.mapEpisodeRow(row) : null;
  }

  async listEpisodes(limit = 50): Promise<EpisodeRow[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      'SELECT * FROM episodes ORDER BY updated_at DESC LIMIT ?',
      [limit],
    );
    return rows.map((row) => this.mapEpisodeRow(row));
  }

  async listEpisodesByStates(
    states: EpisodeState[],
    limit = 20,
  ): Promise<EpisodeRow[]> {
    if (states.length === 0) return [];
    const placeholders = states.map(() => '?').join(', ');
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT * FROM episodes WHERE state IN (${placeholders}) ORDER BY created_at ASC LIMIT ?`,
      [...states, limit],
    );
    return rows.map((row) => this.mapEpisodeRow(row));
  }

  async listMonitorableEpisodesPage(
    limit: number,
    offset: number,
  ): Promise<EpisodeRow[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT * FROM episodes
       WHERE state NOT IN ('rejected', 'collected', 'selected')
       ORDER BY created_at ASC, episode_id ASC
       LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    return rows.map((row) => this.mapEpisodeRow(row));
  }

  async countSelectedEpisodesForDate(dateKst: string): Promise<number> {
    const row = await this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM episodes
       WHERE target_date_kst = ? AND state NOT IN ('rejected')`,
      [dateKst],
    );
    return Number(row?.cnt ?? 0);
  }

  async createEpisodeIfNotExists(params: {
    episodeId: string;
    canonicalId: string;
    targetDateKst: string;
    state: EpisodeState;
    relevanceScore: number;
    selectionReasons: string[];
    advisoryRevision: number;
    advisoryHash: string;
    actor: string;
  }): Promise<{ created: boolean; episode: EpisodeRow }> {
    const existing = await this.getEpisodeByCanonicalId(params.canonicalId);
    if (existing) {
      return { created: false, episode: existing };
    }
    const now = nowIso();
    await this.db.run(
      `INSERT INTO episodes (
        episode_id, canonical_id, target_date_kst, state, relevance_score,
        selection_reasons_json, advisory_revision_at_draft, advisory_hash_at_draft,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.episodeId,
        params.canonicalId,
        params.targetDateKst,
        params.state,
        params.relevanceScore,
        JSON.stringify(params.selectionReasons),
        params.advisoryRevision,
        params.advisoryHash,
        now,
        now,
      ],
    );
    await this.recordEpisodeEvent(
      params.episodeId,
      null,
      params.state,
      params.actor,
      `Selected with score ${params.relevanceScore}`,
      { reasons: params.selectionReasons },
    );
    const created = await this.getEpisode(params.episodeId);
    if (!created) throw new Error(`Failed to reload episode ${params.episodeId}`);
    return { created: true, episode: created };
  }

  async updateEpisodeFields(
    episodeId: string,
    patch: Partial<{
      state: EpisodeState;
      advisoryRevisionAtDraft: number;
      advisoryHashAtDraft: string | null;
      ownerApproved: boolean;
      ownerApprovedAt: string | null;
      ownerApprovedBy: string | null;
      editorialRecord: EditorialRecord | null;
      verificationReport: VerificationReport | null;
      projectJson: unknown | null;
      youtubeMetadata: YouTubePublishMetadata | null;
      renderedVideoPath: string | null;
      thumbnailPath: string | null;
      captionsSrtPath: string | null;
      youtubeVideoId: string | null;
      publishedAt: string | null;
      revisionCount: number;
      lastError: string | null;
    }>,
  ): Promise<void> {
    const columns: string[] = [];
    const values: Array<string | number | null> = [];

    const mapField = (col: string, val: string | number | null) => {
      columns.push(`${col} = ?`);
      values.push(val);
    };

    if (patch.state !== undefined) mapField('state', patch.state);
    if (patch.advisoryRevisionAtDraft !== undefined)
      mapField('advisory_revision_at_draft', patch.advisoryRevisionAtDraft);
    if (patch.advisoryHashAtDraft !== undefined)
      mapField('advisory_hash_at_draft', patch.advisoryHashAtDraft);
    if (patch.ownerApproved !== undefined)
      mapField('owner_approved', patch.ownerApproved ? 1 : 0);
    if (patch.ownerApprovedAt !== undefined)
      mapField('owner_approved_at', patch.ownerApprovedAt);
    if (patch.ownerApprovedBy !== undefined)
      mapField('owner_approved_by', patch.ownerApprovedBy);
    if (patch.editorialRecord !== undefined)
      mapField(
        'editorial_record_json',
        patch.editorialRecord ? JSON.stringify(patch.editorialRecord) : null,
      );
    if (patch.verificationReport !== undefined)
      mapField(
        'verification_report_json',
        patch.verificationReport ? JSON.stringify(patch.verificationReport) : null,
      );
    if (patch.projectJson !== undefined)
      mapField(
        'project_json',
        patch.projectJson ? JSON.stringify(patch.projectJson) : null,
      );
    if (patch.youtubeMetadata !== undefined)
      mapField(
        'youtube_metadata_json',
        patch.youtubeMetadata ? JSON.stringify(patch.youtubeMetadata) : null,
      );
    if (patch.renderedVideoPath !== undefined)
      mapField('rendered_video_path', patch.renderedVideoPath);
    if (patch.thumbnailPath !== undefined)
      mapField('thumbnail_path', patch.thumbnailPath);
    if (patch.captionsSrtPath !== undefined)
      mapField('captions_srt_path', patch.captionsSrtPath);
    if (patch.youtubeVideoId !== undefined)
      mapField('youtube_video_id', patch.youtubeVideoId);
    if (patch.publishedAt !== undefined)
      mapField('published_at', patch.publishedAt);
    if (patch.revisionCount !== undefined)
      mapField('revision_count', patch.revisionCount);
    if (patch.lastError !== undefined) mapField('last_error', patch.lastError);

    mapField('updated_at', nowIso());
    values.push(episodeId);

    await this.db.run(
      `UPDATE episodes SET ${columns.join(', ')} WHERE episode_id = ?`,
      values,
    );
  }

  async recordEpisodeEvent(
    episodeId: string,
    fromState: EpisodeState | null,
    toState: EpisodeState,
    actor: string,
    note?: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.db.run(
      `INSERT INTO episode_events (episode_id, from_state, to_state, actor, note, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        episodeId,
        fromState,
        toState,
        actor,
        note ?? null,
        metadata ? JSON.stringify(metadata) : null,
        nowIso(),
      ],
    );
  }

  async getAiCache(cacheKey: string): Promise<{
    responseJson: string;
    provider: string;
    model: string;
  } | null> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT response_json, provider, model FROM ai_cache WHERE cache_key = ?',
      [cacheKey],
    );
    if (!row) return null;
    return {
      responseJson: String(row.response_json),
      provider: String(row.provider),
      model: String(row.model),
    };
  }

  async saveAiCache(params: {
    cacheKey: string;
    provider: string;
    model: string;
    promptVersion: string;
    responseJson: string;
    inputTokens: number;
    outputTokens: number;
  }): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO ai_cache
        (cache_key, provider, model, prompt_version, response_json, input_tokens, output_tokens, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.cacheKey,
        params.provider,
        params.model,
        params.promptVersion,
        params.responseJson,
        params.inputTokens,
        params.outputTokens,
        nowIso(),
      ],
    );
  }

  async getDailyBudgetUsage(
    dateKst: string,
    provider: string,
  ): Promise<{
    requestCount: number;
    inputTokens: number;
    outputTokens: number;
    neuronsUsed: number;
  }> {
    const row = await this.db.get<Record<string, unknown>>(
      'SELECT * FROM ai_budget_usage WHERE date_kst = ? AND provider = ?',
      [dateKst, provider],
    );
    return {
      requestCount: Number(row?.request_count ?? 0),
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      neuronsUsed: Number(row?.neurons_used ?? 0),
    };
  }

  async incrementDailyBudgetUsage(
    dateKst: string,
    provider: string,
    delta: {
      requests: number;
      inputTokens: number;
      outputTokens: number;
      neuronsUsed?: number;
    },
  ): Promise<void> {
    const now = nowIso();
    await this.db.run(
      `INSERT INTO ai_budget_usage
        (date_kst, provider, request_count, input_tokens, output_tokens, neurons_used, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_kst, provider) DO UPDATE SET
         request_count = ai_budget_usage.request_count + excluded.request_count,
         input_tokens = ai_budget_usage.input_tokens + excluded.input_tokens,
         output_tokens = ai_budget_usage.output_tokens + excluded.output_tokens,
         neurons_used = ai_budget_usage.neurons_used + excluded.neurons_used,
         updated_at = excluded.updated_at`,
      [
        dateKst,
        provider,
        delta.requests,
        delta.inputTokens,
        delta.outputTokens,
        delta.neuronsUsed ?? 0,
        now,
      ],
    );
  }

  async createCorrectionNotice(params: {
    episodeId: string;
    canonicalId: string;
    triggerReason: string;
    previousHash: string | null;
    newHash: string;
    previousStatus: string | null;
    newStatus: string;
    draftNoticeKo: string;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO correction_notices (
        episode_id, canonical_id, trigger_reason, previous_hash, new_hash,
        previous_status, new_status, draft_notice_ko, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.episodeId,
        params.canonicalId,
        params.triggerReason,
        params.previousHash,
        params.newHash,
        params.previousStatus,
        params.newStatus,
        params.draftNoticeKo,
        nowIso(),
      ],
    );
  }

  async listOpenCorrections(): Promise<Array<Record<string, unknown>>> {
    return this.db.all<Record<string, unknown>>(
      'SELECT * FROM correction_notices WHERE resolved = 0 ORDER BY created_at DESC',
    );
  }

  async getLatestOpenCorrectionNoticeForEpisode(episodeId: string): Promise<{
    newHash: string | null;
    newStatus: string | null;
  } | null> {
    const row = await this.db.get<Record<string, unknown>>(
      `SELECT new_hash, new_status
       FROM correction_notices
       WHERE episode_id = ? AND resolved = 0
       ORDER BY id DESC
       LIMIT 1`,
      [episodeId],
    );
    if (!row) return null;
    return {
      newHash: (row.new_hash as string | null) ?? null,
      newStatus: (row.new_status as string | null) ?? null,
    };
  }

  async resolveOpenCorrectionsForEpisode(episodeId: string): Promise<void> {
    await this.db.run(
      `UPDATE correction_notices
       SET resolved = 1, resolved_at = ?
       WHERE episode_id = ? AND resolved = 0`,
      [nowIso(), episodeId],
    );
  }

  private mapCanonicalRow(row: Record<string, unknown>): CanonicalAdvisory {
    return {
      canonicalId: String(row.canonical_id),
      primarySourceId: String(row.primary_source_id),
      title: String(row.title),
      summary: String(row.summary),
      primaryUrl: String(row.primary_url),
      severity: String(row.severity ?? 'UNKNOWN') as SeverityLevel,
      cvssScore: typeof row.cvss_score === 'number' ? row.cvss_score : null,
      isKev: Number(row.is_kev ?? 0) === 1,
      kevDueDate: (row.kev_due_date as string | null) ?? null,
      status: String(row.status ?? 'active') as AdvisoryStatus,
      categories: parseJson<TechCategory[]>(row.categories_json, []),
      affectedProducts: parseJson<string[]>(row.affected_products_json, []),
      affectedVersions: parseJson<string[]>(row.affected_versions_json, []),
      fixedVersions: parseJson<string[]>(row.fixed_versions_json, []),
      sourceUrls: parseJson(row.source_urls_json, []),
      aliases: parseJson<string[]>(row.aliases_json, []),
      conflictFlag: Number(row.conflict_flag ?? 0) === 1,
      conflictNotes: parseJson<string[]>(row.conflict_notes_json, []),
      sourceCount: Number(row.source_count ?? 1),
      revision: Number(row.revision ?? 1),
      contentHash: String(row.content_hash),
      publishedAt: (row.published_at as string | null) ?? null,
      modifiedAt: (row.modified_at as string | null) ?? null,
      firstCollectedAt: String(row.first_collected_at),
      lastCollectedAt: String(row.last_collected_at),
    };
  }

  private mapEpisodeRow(row: Record<string, unknown>): EpisodeRow {
    return {
      episodeId: String(row.episode_id),
      canonicalId: String(row.canonical_id),
      targetDateKst: String(row.target_date_kst),
      state: String(row.state) as EpisodeState,
      relevanceScore: Number(row.relevance_score ?? 0),
      selectionReasons: parseJson<string[]>(row.selection_reasons_json, []),
      advisoryRevisionAtDraft: Number(row.advisory_revision_at_draft ?? 1),
      advisoryHashAtDraft: (row.advisory_hash_at_draft as string | null) ?? null,
      ownerApproved: Number(row.owner_approved ?? 0) === 1,
      ownerApprovedAt: (row.owner_approved_at as string | null) ?? null,
      ownerApprovedBy: (row.owner_approved_by as string | null) ?? null,
      editorialRecord: parseJson<EditorialRecord | null>(
        row.editorial_record_json,
        null,
      ),
      verificationReport: parseJson<VerificationReport | null>(
        row.verification_report_json,
        null,
      ),
      projectJson: parseJson<unknown | null>(row.project_json, null),
      youtubeMetadata: parseJson<YouTubePublishMetadata | null>(
        row.youtube_metadata_json,
        null,
      ),
      renderedVideoPath: (row.rendered_video_path as string | null) ?? null,
      thumbnailPath: (row.thumbnail_path as string | null) ?? null,
      captionsSrtPath: (row.captions_srt_path as string | null) ?? null,
      youtubeVideoId: (row.youtube_video_id as string | null) ?? null,
      publishedAt: (row.published_at as string | null) ?? null,
      revisionCount: Number(row.revision_count ?? 0),
      lastError: (row.last_error as string | null) ?? null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
