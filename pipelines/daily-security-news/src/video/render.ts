import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { FrilRemotionProjectV1 } from './frilremotion-contract.ts';
import type { RenderableProjectProps } from './remotion/NewsVerticalVideo.tsx';

export type RenderOutputSummary = {
  videoPath: string;
  verticalThumbnailPath: string;
  landscapeThumbnailPath: string;
  probe: {
    durationSeconds: number;
    width: number;
    height: number;
    hasAudio: boolean;
    fileSizeBytes: number;
  };
};

export function probeRenderedVideo(videoPath: string): RenderOutputSummary['probe'] {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size:stream=codec_type,width,height',
      '-of',
      'json',
      videoPath,
    ],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(out) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  return {
    durationSeconds: Number.parseFloat(parsed.format?.duration ?? '0'),
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    hasAudio: Boolean(audioStream),
    fileSizeBytes: Number.parseInt(parsed.format?.size ?? '0', 10),
  };
}

export function renderFrilRemotionProject(params: {
  consumerRootDir: string;
  episodeDir: string;
  project: FrilRemotionProjectV1;
  chromeExecutable?: string;
}): RenderOutputSummary {
  const renderedDir = join(params.episodeDir, 'rendered');
  mkdirSync(renderedDir, { recursive: true });

  // Stage local episode assets/audio into Remotion public/render-assets/<projectId>
  const stagedDir = join(
    params.consumerRootDir,
    'public',
    'render-assets',
    params.project.meta.projectId,
  );
  rmSync(stagedDir, { recursive: true, force: true });
  mkdirSync(stagedDir, { recursive: true });

  const publicAssetPaths: Record<string, string> = {};
  for (const asset of params.project.assets) {
    const resolvedAssetPath = resolve(params.episodeDir, asset.path);
    if (!existsSync(resolvedAssetPath)) continue;
    const filename = `${asset.slot}-${basename(resolvedAssetPath)}`;
    copyFileSync(resolvedAssetPath, join(stagedDir, filename));
    publicAssetPaths[asset.slot] = `render-assets/${params.project.meta.projectId}/${filename}`;
  }

  let publicAudioPath: string | null = null;
  const narrationTrack = params.project.audio.tracks.find((t) => {
    if (t.kind !== 'narration') return false;
    return existsSync(resolve(params.episodeDir, t.path));
  });
  if (narrationTrack) {
    const resolvedAudioPath = resolve(params.episodeDir, narrationTrack.path);
    const audioFilename = basename(resolvedAudioPath);
    copyFileSync(resolvedAudioPath, join(stagedDir, audioFilename));
    publicAudioPath = `render-assets/${params.project.meta.projectId}/${audioFilename}`;
  }

  const propsPayload: RenderableProjectProps = {
    project: params.project,
    publicAssetPaths,
    publicAudioPath,
  };
  const propsPath = join(renderedDir, 'remotion-input-props.json');
  writeFileSync(propsPath, JSON.stringify(propsPayload, null, 2), 'utf8');

  const entryPoint = resolve(params.consumerRootDir, 'src/video/remotion/index.ts');
  const videoPath = join(renderedDir, 'video.mp4');
  const verticalThumbnailPath = join(renderedDir, 'thumbnail-vertical.png');
  const landscapeThumbnailPath = join(renderedDir, 'thumbnail-16x9.png');

  const remotionBin = resolve(
    params.consumerRootDir,
    'node_modules/.bin/remotion',
  );
  const browserArgs =
    params.chromeExecutable && existsSync(params.chromeExecutable)
      ? ['--browser-executable', params.chromeExecutable]
      : [];

  execFileSync(
    remotionBin,
    [
      'render',
      entryPoint,
      'SecurityNewsVertical',
      videoPath,
      '--props',
      propsPath,
      '--codec',
      'h264',
      '--pixel-format',
      'yuv420p',
      '--overwrite',
      ...browserArgs,
    ],
    { cwd: params.consumerRootDir, stdio: 'inherit' },
  );

  execFileSync(
    remotionBin,
    [
      'still',
      entryPoint,
      'SecurityNewsThumbVertical',
      verticalThumbnailPath,
      '--props',
      propsPath,
      '--overwrite',
      ...browserArgs,
    ],
    { cwd: params.consumerRootDir, stdio: 'inherit' },
  );

  execFileSync(
    remotionBin,
    [
      'still',
      entryPoint,
      'SecurityNewsThumbLandscape',
      landscapeThumbnailPath,
      '--props',
      propsPath,
      '--overwrite',
      ...browserArgs,
    ],
    { cwd: params.consumerRootDir, stdio: 'inherit' },
  );

  // Clean up transient public staging directory
  rmSync(stagedDir, { recursive: true, force: true });

  const probe = probeRenderedVideo(videoPath);
  return {
    videoPath,
    verticalThumbnailPath,
    landscapeThumbnailPath,
    probe,
  };
}
