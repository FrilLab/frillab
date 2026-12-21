export type FrilRemotionSceneTemplate =
  | 'title-hook'
  | 'fact-card'
  | 'impact-card'
  | 'remediation-card'
  | 'checklist-card'
  | 'source-outro';

export type FrilRemotionAssetBinding = {
  slot: string;
  assetId: string;
  sourceKind: 'frilassets-reviewed' | 'local-fallback-svg' | 'consumer-local';
  mimeType: string;
  path: string;
  license: string;
  sha256: string;
  followupRequired?: boolean;
  followupNote?: string;
};

export type FrilRemotionAudioTrack = {
  id: string;
  kind: 'narration' | 'bed' | 'sfx';
  path: string;
  startFrame: number;
  durationInFrames?: number;
  volume: number;
  origin: 'prepared-audio' | 'external-tts' | 'local-tts' | 'none';
};

export type FrilRemotionScene = {
  id: string;
  template: FrilRemotionSceneTemplate;
  startFrame: number;
  durationInFrames: number;
  badge: string;
  heading: string;
  subheading?: string;
  bullets: string[];
  callout?: string;
  iconSlot?: string;
  backgroundSlot?: string;
  transition: {
    enterFrames: number;
    exitFrames: number;
  };
};

export type FrilRemotionCaption = {
  index: number;
  startMs: number;
  endMs: number;
  startFrame: number;
  endFrame: number;
  text: string;
};

export type FrilRemotionProjectV1 = {
  schemaVersion: 'frilremotion.project/v1';
  meta: {
    projectId: string;
    title: string;
    subtitle?: string;
    locale: 'ko-KR' | 'en-US';
    aspectRatio: '9:16' | '16:9' | '1:1';
    width: number;
    height: number;
    fps: number;
    durationInFrames: number;
    editorialRecordHash?: string;
    createdAt?: string;
  };
  brand: {
    name: string;
    tagline?: string;
    primaryColor: string;
    accentColor: string;
    backgroundColor: string;
    surfaceColor: string;
    textColor: string;
    mutedTextColor: string;
    fontSans: string;
    fontMono: string;
  };
  assets: FrilRemotionAssetBinding[];
  audio: {
    tracks: FrilRemotionAudioTrack[];
  };
  scenes: FrilRemotionScene[];
  captions: FrilRemotionCaption[];
  credits: {
    sources: Array<{ label: string; url: string }>;
    disclosure: string;
  };
};

export function validateFrilRemotionProjectV1(input: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['Project must be a JSON object.'] };
  }
  const p = input as Partial<FrilRemotionProjectV1>;

  if (p.schemaVersion !== 'frilremotion.project/v1') {
    errors.push('schemaVersion must be "frilremotion.project/v1".');
  }
  if (!p.meta) {
    errors.push('meta is required.');
  } else {
    if (p.meta.width !== 1080 || p.meta.height !== 1920) {
      if (p.meta.aspectRatio === '9:16') {
        errors.push('9:16 vertical videos must be 1080x1920.');
      }
    }
    if (p.meta.fps < 24 || p.meta.fps > 60) {
      errors.push('meta.fps must be between 24 and 60.');
    }
    const seconds = p.meta.durationInFrames / p.meta.fps;
    if (seconds < 30 || seconds > 60) {
      errors.push(`Total duration (${seconds.toFixed(1)}s) must be within 30–60s.`);
    }
  }

  if (!p.brand?.primaryColor || !p.brand?.accentColor) {
    errors.push('brand primaryColor and accentColor are required.');
  }
  if (!Array.isArray(p.scenes) || p.scenes.length === 0) {
    errors.push('scenes must contain at least one scene.');
  } else {
    let cursor = 0;
    for (const s of p.scenes) {
      if (s.startFrame < cursor) {
        errors.push(`Scene ${s.id} overlaps previous scene (${s.startFrame} < ${cursor}).`);
      }
      if (s.durationInFrames < 15) {
        errors.push(`Scene ${s.id} durationInFrames must be >= 15.`);
      }
      cursor = s.startFrame + s.durationInFrames;
    }
    if (p.meta && cursor > p.meta.durationInFrames) {
      errors.push(
        `Scenes extend beyond durationInFrames (${cursor} > ${p.meta.durationInFrames}).`,
      );
    }
  }

  if (!Array.isArray(p.captions) || p.captions.length === 0) {
    errors.push('captions must contain synchronized caption entries.');
  }
  if (!p.credits || !Array.isArray(p.credits.sources) || p.credits.sources.length === 0) {
    errors.push('credits.sources must list official source references.');
  }

  return { valid: errors.length === 0, errors };
}
