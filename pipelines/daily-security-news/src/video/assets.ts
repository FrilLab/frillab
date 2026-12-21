import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { sha256Hex } from '../lib/hash.ts';
import type { TechCategory } from '../types.ts';
import type { FrilRemotionAssetBinding } from './frilremotion-contract.ts';

type FrilAssetsCatalogEntry = {
  id: string;
  name?: string;
  status?: string;
  assetLicense?: string | null;
  preview?: string;
  manifest?: string;
};

type FrilAssetsCatalogFile = {
  assets?: FrilAssetsCatalogEntry[];
};

export type FrilAssetsFollowupItem = {
  requestedAssetId: string;
  slot: string;
  reason: string;
  existingDraftDetected: boolean;
  fallbackPath: string;
  recordedAt: string;
};

export type ResolvedAssetsBundle = {
  bindings: FrilRemotionAssetBinding[];
  followups: FrilAssetsFollowupItem[];
};

function categoryIconId(category: TechCategory): string {
  switch (category) {
    case 'nodejs_npm':
    case 'react_nextjs_js_ts':
    case 'github_supply_chain':
      return 'icon/software-package';
    case 'java_spring':
      return 'icon/terminal-console';
    case 'docker_cloud':
      return 'icon/cloud-infrastructure';
    case 'postgres_redis_devtools':
      return 'icon/server-rack';
  }
}

function buildFallbackVerticalBgSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#08101E"/>
      <stop offset="55%" stop-color="#0C172B"/>
      <stop offset="100%" stop-color="#091120"/>
    </linearGradient>
    <radialGradient id="blueGlow" cx="20%" cy="14%" r="48%">
      <stop offset="0%" stop-color="#1186CE" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#1186CE" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="goldGlow" cx="84%" cy="84%" r="42%">
      <stop offset="0%" stop-color="#FFCD49" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#FFCD49" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="90" height="90" patternUnits="userSpaceOnUse">
      <path d="M 90 0 L 0 0 0 90" fill="none" stroke="#1E3557" stroke-width="1" stroke-opacity="0.32"/>
    </pattern>
  </defs>
  <rect width="1080" height="1920" fill="url(#bg)"/>
  <rect width="1080" height="1920" fill="url(#grid)"/>
  <rect width="1080" height="1920" fill="url(#blueGlow)"/>
  <rect width="1080" height="1920" fill="url(#goldGlow)"/>
  <rect x="44" y="44" width="992" height="1832" rx="28" fill="none" stroke="#1186CE" stroke-opacity="0.28" stroke-width="2"/>
  <path d="M 44 160 L 44 44 L 160 44" fill="none" stroke="#1186CE" stroke-width="4"/>
  <path d="M 920 44 L 1036 44 L 1036 160" fill="none" stroke="#FFCD49" stroke-width="4"/>
  <path d="M 44 1760 L 44 1876 L 160 1876" fill="none" stroke="#FFCD49" stroke-width="4"/>
  <path d="M 920 1876 L 1036 1876 L 1036 1760" fill="none" stroke="#1186CE" stroke-width="4"/>
</svg>
`;
}

function buildFallbackShieldIconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <path d="M32 6 L52 14 V30 C52 44 43 53 32 58 C21 53 12 44 12 30 V14 Z" fill="#1186CE" fill-opacity="0.22" stroke="#1186CE" stroke-width="3" stroke-linejoin="round"/>
  <path d="M25 32 L30 37 L40 26" fill="none" stroke="#FFCD49" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
}

function buildFallbackPatchIconSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect x="12" y="14" width="40" height="36" rx="8" fill="#1186CE" fill-opacity="0.20" stroke="#1186CE" stroke-width="3"/>
  <path d="M22 28 L29 33 L22 38" fill="none" stroke="#FFCD49" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <line x1="33" y1="38" x2="43" y2="38" stroke="#FFCD49" stroke-width="3" stroke-linecap="round"/>
</svg>
`;
}

export async function resolveAssetsForEpisode(params: {
  episodeDir: string;
  category: TechCategory;
  frilAssetsRoot?: string;
}): Promise<ResolvedAssetsBundle> {
  const assetsDir = join(params.episodeDir, 'assets');
  mkdirSync(assetsDir, { recursive: true });

  const publicCatalog = new Map<string, FrilAssetsCatalogEntry>();
  const draftCatalog = new Map<string, FrilAssetsCatalogEntry>();

  if (params.frilAssetsRoot) {
    const resolvedRoot = resolve(params.frilAssetsRoot);
    const publicPath = join(resolvedRoot, 'registry', 'public', 'assets.json');
    const allPath = join(resolvedRoot, 'registry', 'assets.json');

    if (existsSync(publicPath)) {
      const parsed = JSON.parse(readFileSync(publicPath, 'utf8')) as FrilAssetsCatalogFile;
      for (const a of parsed.assets ?? []) {
        if (a.status === 'published' && a.assetLicense === 'CC0-1.0') {
          publicCatalog.set(a.id, a);
        }
      }
    }
    if (existsSync(allPath)) {
      const parsed = JSON.parse(readFileSync(allPath, 'utf8')) as FrilAssetsCatalogFile;
      for (const a of parsed.assets ?? []) {
        draftCatalog.set(a.id, a);
      }
    }
  }

  const requestedSlots: Array<{
    slot: string;
    assetId: string;
    fallbackFilename: string;
    fallbackSvg: () => string;
  }> = [
    {
      slot: 'bg-vertical',
      assetId: 'image/tech-grid-vertical-bg',
      fallbackFilename: 'fallback-tech-grid-vertical-bg.svg',
      fallbackSvg: buildFallbackVerticalBgSvg,
    },
    {
      slot: 'icon-primary',
      assetId: 'icon/security-shield',
      fallbackFilename: 'fallback-security-shield.svg',
      fallbackSvg: buildFallbackShieldIconSvg,
    },
    {
      slot: 'icon-category',
      assetId: categoryIconId(params.category),
      fallbackFilename: 'fallback-category-terminal.svg',
      fallbackSvg: buildFallbackPatchIconSvg,
    },
  ];

  const bindings: FrilRemotionAssetBinding[] = [];
  const followups: FrilAssetsFollowupItem[] = [];
  const recordedAt = new Date().toISOString();

  for (const req of requestedSlots) {
    const reviewed = publicCatalog.get(req.assetId);
    if (reviewed && reviewed.preview && params.frilAssetsRoot) {
      const sourcePath = join(resolve(params.frilAssetsRoot), reviewed.preview);
      if (existsSync(sourcePath)) {
        const bytes = readFileSync(sourcePath);
        const hash = await sha256Hex(bytes);
        bindings.push({
          slot: req.slot,
          assetId: req.assetId,
          sourceKind: 'frilassets-reviewed',
          mimeType: sourcePath.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
          path: sourcePath,
          license: reviewed.assetLicense || 'CC0-1.0',
          sha256: hash,
          followupRequired: false,
        });
        continue;
      }
    }

    // Generate clean original geometric SVG fallback & log FrilAssets follow-up
    const fallbackPath = join(assetsDir, req.fallbackFilename);
    const svgText = req.fallbackSvg();
    writeFileSync(fallbackPath, svgText, 'utf8');
    const hash = await sha256Hex(svgText);
    const draft = draftCatalog.get(req.assetId);
    const reason = draft
      ? `FrilAssets entry "${req.assetId}" exists as status="${draft.status ?? 'draft'}" (assetLicense=${String(draft.assetLicense ?? 'null')}); awaiting maintainer CC0-1.0 rights sign-off in FrilAssets.`
      : `FrilAssets reviewed public catalog does not yet include "${req.assetId}".`;

    const relFallbackPath = relative(params.episodeDir, fallbackPath).replaceAll('\\', '/');
    bindings.push({
      slot: req.slot,
      assetId: req.assetId,
      sourceKind: 'local-fallback-svg',
      mimeType: 'image/svg+xml',
      path: relFallbackPath,
      license: 'FrilLab-Original-Fallback',
      sha256: hash,
      followupRequired: true,
      followupNote: reason,
    });

    followups.push({
      requestedAssetId: req.assetId,
      slot: req.slot,
      reason,
      existingDraftDetected: Boolean(draft),
      fallbackPath: relFallbackPath,
      recordedAt,
    });
  }

  writeFileSync(
    join(params.episodeDir, 'frilassets-followup.json'),
    JSON.stringify(
      {
        schemaVersion: 'frilassets-followup/v1',
        recordedAt,
        followups,
      },
      null,
      2,
    ),
    'utf8',
  );

  return { bindings, followups };
}
