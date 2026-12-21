import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sha256Hex, stableStringify } from '../lib/hash.ts';
import type { CanonicalAdvisory, EditorialRecord, ScriptSegmentRole } from '../types.ts';
import { resolveAssetsForEpisode, type ResolvedAssetsBundle } from './assets.ts';
import { prepareEpisodeAudio, type PreparedNarrationAudio } from './audio.ts';
import { buildSynchronizedCaptions, renderSrt, renderVtt } from './captions.ts';
import {
  type FrilRemotionProjectV1,
  type FrilRemotionScene,
  type FrilRemotionSceneTemplate,
  validateFrilRemotionProjectV1,
} from './frilremotion-contract.ts';

const ROLE_TO_TEMPLATE: Record<ScriptSegmentRole, FrilRemotionSceneTemplate> = {
  hook: 'title-hook',
  what_happened: 'fact-card',
  why_it_matters: 'impact-card',
  remediation: 'remediation-card',
  checklist: 'checklist-card',
  outro: 'source-outro',
};

const ROLE_BADGE_KO: Record<ScriptSegmentRole, string> = {
  hook: 'SECURITY BRIEF',
  what_happened: '발생 개요',
  why_it_matters: '개발자 영향',
  remediation: '확인된 조치',
  checklist: '지금 점검할 항목',
  outro: '공식 출처',
};

export type BuiltProjectResult = {
  project: FrilRemotionProjectV1;
  projectJsonPath: string;
  srtPath: string;
  vttPath: string;
  assetsBundle: ResolvedAssetsBundle;
  audio: PreparedNarrationAudio;
};

export async function buildFrilRemotionProjectForEpisode(params: {
  episodeId: string;
  episodeDir: string;
  advisory: CanonicalAdvisory;
  record: EditorialRecord;
  frilAssetsRoot?: string;
  preparedAudioPath?: string;
  externalTtsPath?: string;
  synthesizeLocalMacOsTts?: boolean;
}): Promise<BuiltProjectResult> {
  mkdirSync(params.episodeDir, { recursive: true });
  const fps = 30;

  const assetsBundle = await resolveAssetsForEpisode({
    episodeDir: params.episodeDir,
    category: params.record.category,
    frilAssetsRoot: params.frilAssetsRoot,
  });

  const audio = prepareEpisodeAudio({
    episodeDir: params.episodeDir,
    record: params.record,
    preparedAudioPath: params.preparedAudioPath,
    externalTtsPath: params.externalTtsPath,
    synthesizeLocalMacOsTts: params.synthesizeLocalMacOsTts,
  });

  const segments = params.record.koreanScript.segments;
  const rawTotalSeconds = segments.reduce((sum, s) => sum + s.targetSeconds, 0);

  // Align total duration to actual narration audio when available (clamped cleanly to 30–60s)
  const targetTotalSeconds = audio.durationSeconds
    ? Math.max(30, Math.min(60, Math.ceil(audio.durationSeconds + 1.5)))
    : Math.max(30, Math.min(60, Math.round(rawTotalSeconds)));

  const totalFrames = targetTotalSeconds * fps;
  const scenes: FrilRemotionScene[] = [];
  const captionInputs: Array<{
    segment: (typeof segments)[number];
    startFrame: number;
    durationInFrames: number;
  }> = [];

  let cursorFrame = 0;
  segments.forEach((seg, idx) => {
    const isLast = idx === segments.length - 1;
    const allocatedFrames = isLast
      ? Math.max(45, totalFrames - cursorFrame)
      : Math.max(
          45,
          Math.round((seg.targetSeconds / Math.max(1, rawTotalSeconds)) * totalFrames),
        );

    const scene: FrilRemotionScene = {
      id: seg.id,
      template: ROLE_TO_TEMPLATE[seg.role],
      startFrame: cursorFrame,
      durationInFrames: allocatedFrames,
      badge: `${ROLE_BADGE_KO[seg.role]} · ${params.advisory.canonicalId}`,
      heading: seg.onScreenTitle,
      subheading:
        seg.role === 'hook'
          ? `${params.record.affectedProduct} · 심각도 ${params.advisory.severity}`
          : seg.role === 'remediation'
            ? `영향 버전: ${params.record.confirmedAffectedVersions}`
            : undefined,
      bullets: seg.onScreenBullets,
      callout:
        seg.role === 'remediation'
          ? params.record.confirmedRemediation
          : seg.role === 'outro'
            ? params.record.officialSources[0]?.url
            : undefined,
      iconSlot: seg.role === 'hook' || seg.role === 'what_happened' ? 'icon-primary' : 'icon-category',
      backgroundSlot: 'bg-vertical',
      transition: {
        enterFrames: 12,
        exitFrames: 8,
      },
    };
    scenes.push(scene);
    captionInputs.push({
      segment: seg,
      startFrame: cursorFrame,
      durationInFrames: allocatedFrames,
    });
    cursorFrame += allocatedFrames;
  });

  const captions = buildSynchronizedCaptions(captionInputs, fps);
  const editorialRecordHash = await sha256Hex(stableStringify(params.record));

  const project: FrilRemotionProjectV1 = {
    schemaVersion: 'frilremotion.project/v1',
    meta: {
      projectId: params.episodeId,
      title: params.record.headlineKo,
      subtitle: `${params.record.affectedProduct} (${params.advisory.canonicalId})`,
      locale: 'ko-KR',
      aspectRatio: '9:16',
      width: 1080,
      height: 1920,
      fps,
      durationInFrames: cursorFrame,
      editorialRecordHash,
      createdAt: new Date().toISOString(),
    },
    brand: {
      name: 'FrilLab',
      tagline: 'Free. Frictionless. Lab.',
      primaryColor: '#1186CE',
      accentColor: '#FFCD49',
      backgroundColor: '#08101E',
      surfaceColor: '#0F1C33',
      textColor: '#F8FAFC',
      mutedTextColor: '#A9BCD6',
      fontSans: '"Apple SD Gothic Neo", "Noto Sans KR", -apple-system, BlinkMacSystemFont, sans-serif',
      fontMono: '"D2Coding", "SF Mono", Menlo, monospace',
    },
    assets: assetsBundle.bindings,
    audio: {
      tracks: audio.path
        ? [
            {
              id: 'narration-main',
              kind: 'narration',
              path: relative(params.episodeDir, audio.path).replaceAll('\\', '/'),
              startFrame: 6,
              durationInFrames: audio.durationSeconds
                ? Math.round(audio.durationSeconds * fps)
                : cursorFrame - 12,
              volume: 1.0,
              origin: audio.origin,
            },
          ]
        : [],
    },
    scenes,
    captions,
    credits: {
      sources: params.record.officialSources.map((s) => ({
        label: s.label,
        url: s.url,
      })),
      disclosure: params.record.aiDisclosure.disclosureTextKo,
    },
  };

  const validation = validateFrilRemotionProjectV1(project);
  if (!validation.valid) {
    throw new Error(
      `Generated FrilRemotionProjectV1 failed validation: ${validation.errors.join('; ')}`,
    );
  }

  const projectJsonPath = join(params.episodeDir, 'frilremotion-project.json');
  const srtPath = join(params.episodeDir, 'captions.srt');
  const vttPath = join(params.episodeDir, 'captions.vtt');

  writeFileSync(projectJsonPath, JSON.stringify(project, null, 2), 'utf8');
  writeFileSync(srtPath, renderSrt(captions), 'utf8');
  writeFileSync(vttPath, renderVtt(captions), 'utf8');

  return {
    project,
    projectJsonPath,
    srtPath,
    vttPath,
    assetsBundle,
    audio,
  };
}
