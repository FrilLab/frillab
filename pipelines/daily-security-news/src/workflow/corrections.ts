import {
  isEpisodeEverPublished,
  type PipelineRepository,
} from '../db/repository.ts';
import type { CanonicalAdvisory, EpisodeRow } from '../types.ts';
import { transitionEpisodeState } from './state-machine.ts';

export type CorrectionCheckResult = {
  checkedEpisodes: number;
  flaggedCorrections: Array<{
    episodeId: string;
    canonicalId: string;
    reason: string;
    draftNoticeKo: string;
  }>;
};

export function buildCorrectionNoticeDraftKo(
  episode: EpisodeRow,
  advisory: CanonicalAdvisory,
  reason: string,
): string {
  if (advisory.status === 'withdrawn') {
    return [
      `[정정 및 철회 안내 — ${advisory.canonicalId}]`,
      `원본 공식 권고문(${advisory.primaryUrl})이 철회(withdrawn) 상태로 변경되었습니다.`,
      `해당 에피소드(${episode.episodeId})가 이미 게시된 경우 고정 댓글 및 설명란 상단에 철회 사실을 명시하거나 비공개 전환 여부를 검토하세요.`,
      `사유: ${reason}`,
    ].join('\n');
  }

  return [
    `[보안 권고 업데이트 안내 — ${advisory.canonicalId}]`,
    `영상 초안 작성 이후 공식 권고문 내용이 수정되었습니다 (revision ${episode.advisoryRevisionAtDraft} → ${advisory.revision}).`,
    `확인된 최신 패치/조치: ${advisory.fixedVersions.join(', ') || '공식 권고문에서 최신 버전 확인 필요'}`,
    `심각도: ${advisory.severity}${advisory.conflictFlag ? ' (출처 간 차이 감지 — 수동 검토 필요)' : ''}`,
    `공식 출처: ${advisory.primaryUrl}`,
    `권장 조치: 게시 전이면 스크립트 재검증 및 재렌더링, 게시 후라면 YouTube 설명란과 고정 댓글에 최신 패치 정보를 추가하세요.`,
  ].join('\n');
}

export async function checkAdvisoriesForCorrections(
  repo: PipelineRepository,
  pageSize = 100,
): Promise<CorrectionCheckResult> {
  const flaggedCorrections: CorrectionCheckResult['flaggedCorrections'] = [];
  let checkedEpisodes = 0;
  let offset = 0;

  while (true) {
    const batch = await repo.listMonitorableEpisodesPage(pageSize, offset);
    if (batch.length === 0) break;

    for (const ep of batch) {
      checkedEpisodes++;

      const directAdvisory = await repo.getCanonicalAdvisory(ep.canonicalId);
      if (!directAdvisory) continue;

      // For retained published episodes whose canonical record was consolidated ('merged'),
      // resolve the active winning canonical advisory so genuine future updates/withdrawals
      // still trigger corrections without creating false withdrawal notices.
      let advisory: CanonicalAdvisory | null = directAdvisory;
      if (directAdvisory.status === 'merged') {
        if (!isEpisodeEverPublished(ep)) continue;
        advisory = await repo.resolveActiveCanonicalAdvisory(ep.canonicalId);
        if (!advisory || advisory.status === 'merged') continue;
      }

      const withdrawn = advisory.status === 'withdrawn';
      if (
        !withdrawn &&
        ep.advisoryHashAtDraft !== null &&
        ep.advisoryHashAtDraft === advisory.contentHash
      ) {
        // Current draft already matches the latest active advisory content.
        continue;
      }

      const latestNotice = await repo.getLatestOpenCorrectionNoticeForEpisode(
        ep.episodeId,
      );
      if (
        latestNotice &&
        latestNotice.newHash === advisory.contentHash &&
        latestNotice.newStatus === advisory.status
      ) {
        // Already recorded an open correction notice for this exact advisory hash and status.
        continue;
      }

      const baselineHash = latestNotice?.newHash ?? ep.advisoryHashAtDraft;
      const hashChanged =
        baselineHash !== null && advisory.contentHash !== baselineHash;
      const newlyWithdrawn = withdrawn && latestNotice?.newStatus !== 'withdrawn';

      if (!newlyWithdrawn && !hashChanged) continue;

      const reason = withdrawn
        ? `Source advisory ${advisory.canonicalId} was marked WITHDRAWN`
        : `Source advisory ${advisory.canonicalId} updated (revision ${ep.advisoryRevisionAtDraft} -> ${advisory.revision})`;

      const draftNoticeKo = buildCorrectionNoticeDraftKo(ep, advisory, reason);

      await repo.createCorrectionNotice({
        episodeId: ep.episodeId,
        canonicalId: advisory.canonicalId,
        triggerReason: reason,
        previousHash: baselineHash,
        newHash: advisory.contentHash,
        previousStatus: latestNotice?.newStatus ?? ep.state,
        newStatus: advisory.status,
        draftNoticeKo,
      });

      if (
        ep.state === 'verified' ||
        ep.state === 'approved' ||
        ep.state === 'rendered' ||
        ep.state === 'ready_for_upload' ||
        ep.state === 'published'
      ) {
        await transitionEpisodeState(
          repo,
          ep,
          'correction_required',
          'correction-watcher',
          reason,
        );
      } else if (ep.state === 'correction_required') {
        await repo.recordEpisodeEvent(
          ep.episodeId,
          'correction_required',
          'correction_required',
          'correction-watcher',
          reason,
        );
      }

      flaggedCorrections.push({
        episodeId: ep.episodeId,
        canonicalId: advisory.canonicalId,
        reason,
        draftNoticeKo,
      });
    }

    if (batch.length < pageSize) break;
    offset += batch.length;
  }

  return {
    checkedEpisodes,
    flaggedCorrections,
  };
}
