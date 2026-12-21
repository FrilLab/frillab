import type { PipelineRepository } from '../db/repository.ts';
import type { EpisodeRow, EpisodeState } from '../types.ts';

export const ALLOWED_TRANSITIONS: Record<EpisodeState, EpisodeState[]> = {
  collected: ['selected', 'rejected'],
  selected: ['drafted', 'needs_revision', 'deferred_budget', 'rejected', 'failed'],
  deferred_budget: ['selected', 'drafted', 'rejected'],
  drafted: ['verified', 'needs_review', 'needs_revision', 'rejected', 'failed'],
  needs_review: ['verified', 'needs_revision', 'rejected'],
  needs_revision: ['drafted', 'rejected'],
  verified: ['approved', 'needs_revision', 'rejected', 'correction_required'],
  approved: ['rendered', 'needs_revision', 'rejected', 'correction_required', 'failed'],
  rendered: ['ready_for_upload', 'needs_revision', 'correction_required', 'failed'],
  ready_for_upload: ['published', 'needs_revision', 'correction_required', 'failed'],
  published: ['correction_required'],
  correction_required: ['needs_revision', 'published', 'rejected'],
  rejected: ['selected'],
  failed: ['selected', 'drafted', 'approved', 'rendered'],
};

export function canTransition(from: EpisodeState, to: EpisodeState): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export async function transitionEpisodeState(
  repo: PipelineRepository,
  episode: EpisodeRow,
  toState: EpisodeState,
  actor: string,
  note?: string,
  patch: Parameters<PipelineRepository['updateEpisodeFields']>[1] = {},
): Promise<EpisodeRow> {
  if (!canTransition(episode.state, toState)) {
    throw new Error(
      `Invalid episode state transition for ${episode.episodeId}: ${episode.state} -> ${toState}`,
    );
  }
  await repo.updateEpisodeFields(episode.episodeId, {
    ...patch,
    state: toState,
  });
  await repo.recordEpisodeEvent(
    episode.episodeId,
    episode.state,
    toState,
    actor,
    note,
  );
  const updated = await repo.getEpisode(episode.episodeId);
  if (!updated) throw new Error(`Episode ${episode.episodeId} disappeared after update.`);
  return updated;
}
