import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { FadeIn } from '../components/fade-in/FadeIn.tsx';
import type {
  FrilRemotionProjectV1,
  FrilRemotionScene,
} from '../frilremotion-contract.ts';

export type RenderableProjectProps = {
  project: FrilRemotionProjectV1;
  /** Map from asset slot -> relative filename inside public/render-assets/ */
  publicAssetPaths: Record<string, string>;
  /** Relative filename inside public/render-assets/ for narration audio */
  publicAudioPath?: string | null;
};

function BrandHeader({
  brand,
  badge,
  progress,
}: {
  brand: FrilRemotionProjectV1['brand'];
  badge: string;
  progress: number;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        top: 84,
        left: 72,
        right: 72,
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontFamily: brand.fontSans,
            fontSize: 38,
            fontWeight: 800,
            letterSpacing: '-0.02em',
          }}
        >
          <span style={{ color: brand.primaryColor }}>Fril</span>
          <span style={{ color: brand.accentColor, marginLeft: -10 }}>Lab</span>
          <span
            style={{
              marginLeft: 14,
              fontSize: 22,
              fontWeight: 600,
              color: brand.mutedTextColor,
              letterSpacing: '0.06em',
            }}
          >
            SECURITY BRIEF
          </span>
        </div>
        <div
          style={{
            padding: '8px 18px',
            borderRadius: 999,
            border: `1.5px solid ${brand.primaryColor}`,
            backgroundColor: 'rgba(17, 134, 206, 0.16)',
            color: brand.textColor,
            fontFamily: brand.fontMono,
            fontSize: 21,
            fontWeight: 700,
          }}
        >
          {badge.split('·')[1]?.trim() || 'OFFICIAL'}
        </div>
      </div>
      <div
        style={{
          width: '100%',
          height: 6,
          borderRadius: 999,
          backgroundColor: 'rgba(169, 188, 214, 0.22)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${Math.max(2, Math.min(100, progress * 100))}%`,
            height: '100%',
            background: `linear-gradient(90deg, ${brand.primaryColor}, ${brand.accentColor})`,
          }}
        />
      </div>
    </div>
  );
}

function SceneCard({
  scene,
  brand,
  iconPublicPath,
  sources,
}: {
  scene: FrilRemotionScene;
  brand: FrilRemotionProjectV1['brand'];
  iconPublicPath?: string;
  sources: FrilRemotionProjectV1['credits']['sources'];
}) {
  const frame = useCurrentFrame();
  const enterFrames = Math.max(1, scene.transition.enterFrames || 12);
  const translateY = interpolate(frame, [0, enterFrames], [26, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const isHook = scene.template === 'title-hook';
  const isRemediation = scene.template === 'remediation-card';
  const isOutro = scene.template === 'source-outro';

  return (
    <FadeIn durationInFrames={enterFrames}>
      <div
        style={{
          position: 'absolute',
          top: 230,
          left: 72,
          right: 112,
          transform: `translateY(${translateY}px)`,
          display: 'flex',
          flexDirection: 'column',
          gap: 28,
          fontFamily: brand.fontSans,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          {iconPublicPath ? (
            <div
              style={{
                width: 72,
                height: 72,
                borderRadius: 18,
                backgroundColor: 'rgba(15, 28, 51, 0.9)',
                border: `2px solid ${isRemediation ? brand.accentColor : brand.primaryColor}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Img
                src={staticFile(iconPublicPath)}
                style={{ width: 46, height: 46 }}
              />
            </div>
          ) : null}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '10px 20px',
              borderRadius: 12,
              backgroundColor: isRemediation
                ? 'rgba(255, 205, 73, 0.16)'
                : 'rgba(17, 134, 206, 0.2)',
              border: `1.5px solid ${isRemediation ? brand.accentColor : brand.primaryColor}`,
              color: isRemediation ? brand.accentColor : '#7DD3FC',
              fontSize: 27,
              fontWeight: 700,
            }}
          >
            {scene.badge.split('·')[0]?.trim()}
          </div>
        </div>

        <h1
          style={{
            margin: 0,
            color: brand.textColor,
            fontSize: isHook ? 66 : 56,
            lineHeight: 1.24,
            fontWeight: 800,
            letterSpacing: '-0.02em',
            wordBreak: 'keep-all',
          }}
        >
          {scene.heading}
        </h1>

        {scene.subheading ? (
          <div
            style={{
              color: brand.accentColor,
              fontSize: 30,
              fontWeight: 700,
              lineHeight: 1.35,
              wordBreak: 'keep-all',
            }}
          >
            {scene.subheading}
          </div>
        ) : null}

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
            marginTop: 8,
          }}
        >
          {scene.bullets.map((bullet, idx) => {
            const bulletDelay = Math.min(20, 6 + idx * 6);
            const bulletOpacity = interpolate(
              frame,
              [bulletDelay, bulletDelay + 10],
              [0, 1],
              { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
            );
            return (
              <div
                key={idx}
                style={{
                  opacity: bulletOpacity,
                  backgroundColor: 'rgba(15, 28, 51, 0.88)',
                  border: '1.5px solid rgba(148, 163, 184, 0.24)',
                  borderLeft: `6px solid ${idx === 0 ? brand.primaryColor : brand.accentColor}`,
                  borderRadius: 18,
                  padding: '24px 28px',
                  color: brand.textColor,
                  fontSize: 34,
                  lineHeight: 1.42,
                  fontWeight: 600,
                  wordBreak: 'keep-all',
                }}
              >
                {bullet}
              </div>
            );
          })}
        </div>

        {scene.callout ? (
          <div
            style={{
              marginTop: 4,
              backgroundColor: 'rgba(17, 134, 206, 0.16)',
              border: `2px solid ${brand.accentColor}`,
              borderRadius: 18,
              padding: '22px 28px',
              color: brand.accentColor,
              fontFamily: isOutro ? brand.fontMono : brand.fontSans,
              fontSize: isOutro ? 24 : 30,
              fontWeight: 700,
              lineHeight: 1.4,
              wordBreak: 'break-all',
            }}
          >
            {scene.callout}
          </div>
        ) : null}

        {isOutro && sources.length > 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              marginTop: 4,
              padding: '18px 24px',
              borderRadius: 14,
              backgroundColor: 'rgba(8, 16, 30, 0.82)',
              border: '1px solid rgba(169, 188, 214, 0.25)',
            }}
          >
            {sources.slice(0, 3).map((src, idx) => (
              <div
                key={idx}
                style={{
                  color: brand.mutedTextColor,
                  fontFamily: brand.fontMono,
                  fontSize: 21,
                  lineHeight: 1.35,
                  wordBreak: 'break-all',
                }}
              >
                • {src.label}: {src.url}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </FadeIn>
  );
}

export const NewsVerticalVideo: React.FC<RenderableProjectProps> = ({
  project,
  publicAssetPaths,
  publicAudioPath,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = durationInFrames > 0 ? frame / durationInFrames : 0;

  const activeScene =
    project.scenes.find(
      (s) => frame >= s.startFrame && frame < s.startFrame + s.durationInFrames,
    ) ?? project.scenes[project.scenes.length - 1];

  const activeCaption = project.captions.find(
    (c) => frame >= c.startFrame && frame < c.endFrame,
  );

  const bgPath = publicAssetPaths['bg-vertical'];

  return (
    <AbsoluteFill
      style={{
        backgroundColor: project.brand.backgroundColor,
        color: project.brand.textColor,
        fontFamily: project.brand.fontSans,
      }}
    >
      {bgPath ? (
        <Img
          src={staticFile(bgPath)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
      ) : null}

      <BrandHeader
        brand={project.brand}
        badge={activeScene?.badge ?? project.meta.projectId}
        progress={progress}
      />

      {project.scenes.map((scene) => (
        <Sequence
          key={scene.id}
          from={scene.startFrame}
          durationInFrames={scene.durationInFrames}
        >
          <SceneCard
            scene={scene}
            brand={project.brand}
            iconPublicPath={
              scene.iconSlot ? publicAssetPaths[scene.iconSlot] : undefined
            }
            sources={project.credits.sources}
          />
        </Sequence>
      ))}

      {/* Synchronized Korean Captions Bar (above YouTube Shorts lower overlay safe zone) */}
      {activeCaption ? (
        <div
          style={{
            position: 'absolute',
            left: 64,
            right: 112,
            bottom: 290,
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              backgroundColor: 'rgba(8, 16, 30, 0.92)',
              border: `1.5px solid rgba(255, 205, 73, 0.55)`,
              borderRadius: 16,
              padding: '20px 30px',
              color: '#FFFFFF',
              fontSize: 38,
              lineHeight: 1.38,
              fontWeight: 700,
              textAlign: 'center',
              wordBreak: 'keep-all',
              boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            }}
          >
            {activeCaption.text}
          </div>
        </div>
      ) : null}

      {/* Footer source attribution strip */}
      <div
        style={{
          position: 'absolute',
          left: 72,
          right: 112,
          bottom: 150,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          color: project.brand.mutedTextColor,
          fontSize: 22,
          lineHeight: 1.35,
        }}
      >
        <div style={{ fontFamily: project.brand.fontMono, color: '#93C5FD' }}>
          출처: {project.credits.sources.map((s) => s.label).join(' · ')}
        </div>
        <div style={{ opacity: 0.85 }}>{project.credits.disclosure}</div>
      </div>

      {publicAudioPath ? (
        <Audio src={staticFile(publicAudioPath)} startFrom={0} volume={1} />
      ) : null}
    </AbsoluteFill>
  );
};
