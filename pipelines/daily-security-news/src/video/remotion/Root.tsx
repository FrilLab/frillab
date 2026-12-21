import React from 'react';
import { Composition, Still } from 'remotion';
import type { FrilRemotionProjectV1 } from '../frilremotion-contract.ts';
import {
  NewsVerticalVideo,
  type RenderableProjectProps,
} from './NewsVerticalVideo.tsx';
import { ThumbnailCard } from './ThumbnailCard.tsx';

const DEFAULT_PROJECT: FrilRemotionProjectV1 = {
  schemaVersion: 'frilremotion.project/v1',
  meta: {
    projectId: 'preview-placeholder',
    title: 'FrilLab 일일 보안 브리핑 미리보기',
    subtitle: 'PREVIEW',
    locale: 'ko-KR',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 900,
  },
  brand: {
    name: 'FrilLab',
    primaryColor: '#1186CE',
    accentColor: '#FFCD49',
    backgroundColor: '#08101E',
    surfaceColor: '#0F1C33',
    textColor: '#F8FAFC',
    mutedTextColor: '#A9BCD6',
    fontSans: '"Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
    fontMono: '"D2Coding", monospace',
  },
  assets: [],
  audio: { tracks: [] },
  scenes: [
    {
      id: 'preview',
      template: 'title-hook',
      startFrame: 0,
      durationInFrames: 900,
      badge: 'PREVIEW · OFFICIAL',
      heading: 'FrilLab 개발자 보안 뉴스 렌더러',
      bullets: ['실제 에피소드 project.json을 입력 props로 전달하여 렌더링합니다.'],
      transition: { enterFrames: 12, exitFrames: 8 },
    },
  ],
  captions: [
    {
      index: 1,
      startMs: 0,
      endMs: 3000,
      startFrame: 0,
      endFrame: 90,
      text: 'FrilLab 개발자 보안 브리핑',
    },
  ],
  credits: {
    sources: [{ label: 'FrilLab', url: 'https://frillab.com' }],
    disclosure: 'Preview fixture',
  },
};

const defaultProps: RenderableProjectProps = {
  project: DEFAULT_PROJECT,
  publicAssetPaths: {},
  publicAudioPath: null,
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="SecurityNewsVertical"
        component={NewsVerticalVideo}
        durationInFrames={900}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={defaultProps}
        calculateMetadata={({ props }) => ({
          durationInFrames: props.project.meta.durationInFrames,
          fps: props.project.meta.fps,
          width: props.project.meta.width,
          height: props.project.meta.height,
        })}
      />
      <Still
        id="SecurityNewsThumbVertical"
        component={ThumbnailCard}
        width={1080}
        height={1920}
        defaultProps={defaultProps}
      />
      <Still
        id="SecurityNewsThumbLandscape"
        component={ThumbnailCard}
        width={1280}
        height={720}
        defaultProps={defaultProps}
      />
    </>
  );
};
