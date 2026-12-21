import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  CanonicalAdvisory,
  EditorialRecord,
  YouTubePublishMetadata,
} from '../types.ts';
import type { FrilRemotionProjectV1 } from '../video/frilremotion-contract.ts';

const CATEGORY_TAGS: Record<string, string[]> = {
  nodejs_npm: ['Nodejs', 'npm', 'JavaScript', '백엔드보안'],
  react_nextjs_js_ts: ['React', 'Nextjs', 'TypeScript', '프론트엔드보안'],
  java_spring: ['Java', 'Spring', 'SpringSecurity', '백엔드보안'],
  docker_cloud: ['Docker', 'Kubernetes', '클라우드보안', 'DevOps'],
  github_supply_chain: ['GitHub', '공급망보안', 'CI_CD', 'DevSecOps'],
  postgres_redis_devtools: ['PostgreSQL', 'Redis', '개발자보안', '인프라보안'],
};

export function generateYouTubeMetadata(params: {
  episodeId: string;
  advisory: CanonicalAdvisory;
  record: EditorialRecord;
  project: FrilRemotionProjectV1;
}): YouTubePublishMetadata {
  const baseTitle = `[FrilLab 보안 브리핑] ${params.record.headlineKo}`;
  const title =
    baseTitle.length <= 98
      ? baseTitle
      : `${baseTitle.slice(0, 95).trim()}...`;

  const sourcesBlock = params.record.officialSources
    .map((s) => `- ${s.label}: ${s.url}`)
    .join('\n');

  const checklistBlock = params.record.developerChecklist
    .map((c, idx) => `${idx + 1}. ${c}`)
    .join('\n');

  const uncertaintyBlock =
    params.record.uncertainties.length > 0
      ? `\n[확인 중 / 제한 사항]\n${params.record.uncertainties.map((u) => `- ${u}`).join('\n')}\n`
      : '';

  const attributionNotes = params.project.assets.map(
    (a) => `${a.slot}: ${a.assetId} (${a.sourceKind}, license: ${a.license})`,
  );

  const description = [
    `${params.record.headlineKo}`,
    '',
    `■ 핵심 요약`,
    params.record.whatHappened,
    '',
    `■ 영향 대상 및 버전`,
    `- 대상: ${params.record.affectedProduct}`,
    `- 확인된 영향 버전: ${params.record.confirmedAffectedVersions}`,
    `- 확인된 패치/조치: ${params.record.confirmedRemediation}`,
    '',
    `■ 개발자 점검 체크리스트`,
    checklistBlock,
    uncertaintyBlock.trimEnd(),
    '',
    `■ 공식 출처`,
    sourcesBlock,
    '',
    `■ 제작 및 고지 사항`,
    params.record.aiDisclosure.disclosureTextKo,
    '본 영상은 공식 보안 권고문을 바탕으로 제작된 개발자 교육용 요약입니다. 프로덕션 적용 전 반드시 공식 권고문과 릴리스 노트를 직접 확인하세요.',
    '',
    '#FrilLab #개발자보안 #보안뉴스 #Shorts',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  const tags = Array.from(
    new Set([
      'FrilLab',
      '개발자보안',
      '보안뉴스',
      'CVE',
      params.advisory.canonicalId,
      ...(CATEGORY_TAGS[params.record.category] ?? []),
    ]),
  ).slice(0, 12);

  const manualUploadChecklist = [
    '1. rendered/video.mp4 재생 및 한국어 자막·음성 싱크 최종 확인',
    '2. 모든 버전 번호, CVE/GHSA ID, 공식 출처 링크가 최신 공식 권고문과 일치하는지 확인',
    '3. YouTube Studio → 업로드 → Shorts/동영상 업로드 후 제목·설명·태그 붙여넣기',
    '4. captions.srt 자막 파일 업로드 (한국어)',
    '5. AI/합성 음성 사용 여부 확인 (실제 인물·현실 사건 변조가 아닌 교육 그래픽/TTS임을 검토하고 필요 시 YouTube 고지 설정 확인)',
    '6. 처음에는 비공개(Private) 또는 일부 공개(Unlisted)로 검수 후 공개 전환',
    `7. 업로드 완료 후 실제 YouTube Video ID 기록: npm run cli -- mark-published --episode ${params.episodeId} --video-id <YOUTUBE_VIDEO_ID>`,
  ];

  return {
    episodeId: params.episodeId,
    canonicalId: params.advisory.canonicalId,
    title,
    description,
    tags,
    categoryId: '28', // Science & Technology
    defaultLanguage: 'ko',
    privacyStatus: 'private',
    containsSyntheticMedia: params.record.aiDisclosure.containsAlteredRealisticMedia,
    disclosureSummaryKo: params.record.aiDisclosure.disclosureTextKo,
    officialSources: params.record.officialSources.map((s) => ({
      label: s.label,
      url: s.url,
    })),
    attributionNotes,
    manualUploadChecklist,
  };
}

export function writeManualUploadBundle(params: {
  episodeDir: string;
  metadata: YouTubePublishMetadata;
}): { metadataPath: string; checklistPath: string } {
  const bundleDir = join(params.episodeDir, 'upload-bundle');
  mkdirSync(bundleDir, { recursive: true });

  const metadataPath = join(bundleDir, 'youtube-metadata.json');
  const checklistPath = join(bundleDir, 'UPLOAD_CHECKLIST.md');

  writeFileSync(metadataPath, JSON.stringify(params.metadata, null, 2), 'utf8');

  const md = [
    `# Manual YouTube Upload Bundle — ${params.metadata.episodeId}`,
    '',
    `- **Canonical ID**: \`${params.metadata.canonicalId}\``,
    `- **Default Privacy**: \`${params.metadata.privacyStatus}\` (require owner confirmation before setting Public)`,
    `- **YouTube Category**: \`${params.metadata.categoryId}\` (Science & Technology)`,
    `- **Synthetic/Altered Realistic Media Flag**: \`${String(params.metadata.containsSyntheticMedia)}\``,
    '',
    '## Title',
    '',
    '```text',
    params.metadata.title,
    '```',
    '',
    '## Description',
    '',
    '```text',
    params.metadata.description,
    '```',
    '',
    '## Tags',
    '',
    params.metadata.tags.map((t) => `\`${t}\``).join(', '),
    '',
    '## Asset Attribution & Provenance',
    '',
    ...params.metadata.attributionNotes.map((n) => `- ${n}`),
    '',
    '## Manual Upload Checklist',
    '',
    ...params.metadata.manualUploadChecklist.map((step) => `- [ ] ${step}`),
    '',
  ].join('\n');

  writeFileSync(checklistPath, md, 'utf8');
  return { metadataPath, checklistPath };
}
