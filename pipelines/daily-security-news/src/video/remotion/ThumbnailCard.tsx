import React from 'react';
import { AbsoluteFill, Img, staticFile } from 'remotion';
import type { RenderableProjectProps } from './NewsVerticalVideo.tsx';

export const ThumbnailCard: React.FC<RenderableProjectProps> = ({
  project,
  publicAssetPaths,
}) => {
  const hook = project.scenes[0];
  const bgPath = publicAssetPaths['bg-vertical'];
  const iconPath = publicAssetPaths['icon-primary'];

  return (
    <AbsoluteFill
      style={{
        backgroundColor: project.brand.backgroundColor,
        color: project.brand.textColor,
        fontFamily: project.brand.fontSans,
        padding: 72,
        justifyContent: 'space-between',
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
            opacity: 0.9,
          }}
        />
      ) : null}

      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ fontSize: 44, fontWeight: 800 }}>
          <span style={{ color: project.brand.primaryColor }}>Fril</span>
          <span style={{ color: project.brand.accentColor }}>Lab</span>
          <span
            style={{
              marginLeft: 18,
              fontSize: 26,
              color: project.brand.mutedTextColor,
            }}
          >
            DAILY SECURITY BRIEF
          </span>
        </div>
        {iconPath ? (
          <Img src={staticFile(iconPath)} style={{ width: 68, height: 68 }} />
        ) : null}
      </div>

      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          gap: 26,
        }}
      >
        <div
          style={{
            alignSelf: 'flex-start',
            padding: '10px 22px',
            borderRadius: 12,
            backgroundColor: 'rgba(255, 205, 73, 0.16)',
            border: `2px solid ${project.brand.accentColor}`,
            color: project.brand.accentColor,
            fontFamily: project.brand.fontMono,
            fontSize: 28,
            fontWeight: 700,
          }}
        >
          {project.meta.subtitle}
        </div>
        <div
          style={{
            fontSize: 64,
            fontWeight: 800,
            lineHeight: 1.22,
            wordBreak: 'keep-all',
          }}
        >
          {project.meta.title}
        </div>
        {hook?.bullets?.[0] ? (
          <div
            style={{
              fontSize: 34,
              color: '#DBEAFE',
              fontWeight: 600,
              lineHeight: 1.38,
              wordBreak: 'keep-all',
            }}
          >
            {hook.bullets[0]}
          </div>
        ) : null}
      </div>

      <div
        style={{
          position: 'relative',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderTop: '2px solid rgba(17, 134, 206, 0.35)',
          paddingTop: 22,
          color: project.brand.mutedTextColor,
          fontSize: 24,
          fontFamily: project.brand.fontMono,
        }}
      >
        <span>공식 보안 권고문 기반 개발자 요약</span>
        <span style={{ color: project.brand.accentColor }}>frillab.com</span>
      </div>
    </AbsoluteFill>
  );
};
