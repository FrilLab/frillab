import type { Locale } from './content';

type Localized = Record<Locale, string>;
export type Category =
  | 'ecosystem'
  | 'tools'
  | 'products'
  | 'spatial'
  | 'engineering';
export type Project = {
  id: string;
  name: string;
  category: Category;
  description: Localized;
  repository?: string;
} & (
  | { site: string; siteStatus: 'planned' | 'configured' | 'endpoint' }
  | { site?: never; siteStatus?: never }
);
const github = 'https://github.com/FrilLab/';
const site = (subdomain: string) => 'https://' + subdomain + '.frillab.com';
function project(
  id: string,
  name: string,
  subdomain: string | null,
  category: Category,
  en: string,
  ko: string,
  siteStatus: NonNullable<Project['siteStatus']> = 'planned',
): Project {
  const base = {
    id,
    name,
    category,
    description: { en, ko },
    repository: github + id,
  };
  return subdomain === null
    ? base
    : { ...base, site: site(subdomain), siteStatus };
}
// Public disclosure allowlist. Never derive repository URLs for private products.
export const projects: Project[] = [
  project(
    'frilassets',
    'FrilAssets',
    'assets',
    'ecosystem',
    'Reviewed reusable models, images, materials and environments.',
    '검토된 재사용 모델, 이미지, 재질 및 환경 에셋.',
  ),
  project(
    'friladd',
    'FrilAdd',
    'add',
    'ecosystem',
    'Verified source and asset distribution CLI.',
    '검증된 소스·에셋 배포 명령줄 도구.',
  ),
  project(
    'frilcraft',
    'FrilCraft',
    'craft',
    'ecosystem',
    'Reusable web components and interactive scenes.',
    '재사용 웹 컴포넌트와 인터랙티브 장면.',
  ),
  project(
    'frilregistry',
    'FrilRegistry',
    'registry',
    'ecosystem',
    'Reviewed provider discovery and verification.',
    '검토된 공급자 탐색 및 검증.',
    'endpoint',
  ),
  project(
    'frilremotion',
    'FrilRemotion',
    'remotion',
    'ecosystem',
    'Early-stage motion and video source library.',
    '초기 개발 단계의 모션 및 영상 소스 라이브러리.',
  ),
  {
    id: 'frilstudio',
    name: 'FrilStudio',
    category: 'products',
    description: {
      en: 'Digital invitations and interactive event experiences.',
      ko: '디지털 초대장과 인터랙티브 행사 경험.',
    },
    site: site('studio'),
    siteStatus: 'configured',
  },
  project(
    'frillens',
    'FrilLens',
    null,
    'tools',
    'Frontend rendering resource inspector scaffold; capture is planned.',
    '프론트엔드 렌더링 리소스 검사 도구의 초기 구현. 캡처 기능은 계획 중.',
  ),
  project(
    'frilsub',
    'FrilSub',
    null,
    'tools',
    'Detect, extract and edit web video subtitles locally.',
    '웹 영상 자막을 로컬에서 탐색·추출·편집.',
  ),
  project(
    'frilvault',
    'FrilVault',
    null,
    'tools',
    'Local-first workspace knowledge and source-anchored notes.',
    '로컬 우선 작업공간 지식 관리 및 소스 위치 기반 노트.',
  ),
  project(
    'dustfril',
    'DustFril',
    null,
    'tools',
    'Development artifact analysis and cleanup; macOS distribution is under construction.',
    '개발 산출물 분석 및 정리. macOS 배포 준비 중.',
  ),
  project(
    'frilume',
    'Frilume',
    null,
    'tools',
    'Responsive Tistory blog skin.',
    '반응형 티스토리 블로그 스킨.',
  ),
  project(
    'frilday',
    'FrilDay',
    null,
    'products',
    'Timer-first time planning and review.',
    '타이머 중심의 시간 계획 및 회고.',
  ),
  project(
    'sisyphus',
    'Sisyphus Academy',
    null,
    'products',
    'Personal knowledge capture and structured enrichment.',
    '개인 지식 수집 및 구조화.',
  ),
  project(
    'copc-adapter',
    'COPC Adapter',
    null,
    'spatial',
    'Stream and visualize COPC point clouds.',
    'COPC 포인트 클라우드 스트리밍 및 시각화.',
  ),
  project(
    'copc-tiles',
    'COPC Tiles',
    null,
    'spatial',
    'Create standard 3D Tiles content from COPC sources.',
    'COPC 소스로 표준 3D Tiles 콘텐츠 생성.',
  ),
  project(
    'copc-tiles-validate',
    'COPC Tiles Validate',
    null,
    'spatial',
    'Structural validation of local 3D Tiles assets.',
    '로컬 3D Tiles 에셋 구조 검증.',
  ),
  project(
    'Engineering-Standard',
    'Engineering Standard',
    null,
    'engineering',
    'Shared development and engineering conventions.',
    '공통 개발 및 엔지니어링 표준.',
  ),
];
export function getProject(id: string): Project {
  const project = projects.find((p) => p.id === id);
  if (!project) throw new Error('Unknown public project: ' + id);
  return project;
}
export const directoryCopy = {
  en: {
    planned: 'Website planned',
    configured: 'Product address',
    endpoint: 'Directory endpoint configured; website planned',
    github: 'GitHub',
    visit: 'Visit website',
  },
  ko: {
    planned: '웹사이트 준비 중',
    configured: '제품 주소',
    endpoint: '디렉터리 엔드포인트 설정됨 · 웹사이트 준비 중',
    github: 'GitHub',
    visit: '웹사이트 이동',
  },
} satisfies Record<Locale, Record<string, string>>;

export const sectionCopy = {
  en: {
    copc: 'COPC projects',
    copcIntro:
      'Independent spatial-data libraries for Cloud Optimized Point Cloud (COPC) visualization, 3D Tiles generation and structural validation.',
    tools: 'Tools',
    toolsIntro: 'Focused, independent utilities for developers and creators.',
    ecosystemIntro:
      'The shared creation and distribution ecosystem: assets, reusable source, provider discovery and motion.',
    workflow: 'Ecosystem projects',
    workflowHint: 'Select a project to explore its role.',
    workflowNote:
      'FrilAssets supplies resources; FrilAdd distributes source and assets; FrilCraft composes interactive components. FrilRegistry handles provider discovery, and FrilRemotion builds reusable motion. Products consume compatible resources independently.',
    roles: {
      frilassets: 'Create',
      friladd: 'Distribute',
      frilcraft: 'Compose',
      frilregistry: 'Discover',
      frilremotion: 'Animate',
    },
  },
  ko: {
    copc: 'COPC 프로젝트',
    copcIntro:
      '클라우드 최적화 포인트 클라우드(COPC)의 시각화, 3D Tiles 생성 및 구조 검증을 위한 독립 공간 데이터 라이브러리.',
    tools: '도구',
    toolsIntro: '개발자와 창작자를 위한 단일 목적의 독립 도구.',
    ecosystemIntro:
      '에셋, 재사용 소스, 공급자 탐색과 모션을 연결하는 제작 및 배포 생태계.',
    workflow: '생태계 프로젝트',
    workflowHint: '프로젝트를 선택하면 역할을 확인할 수 있습니다.',
    workflowNote:
      'FrilAssets는 리소스를 제작하고, FrilAdd는 소스와 에셋을 배포하며, FrilCraft는 인터랙티브 컴포넌트를 조합합니다. FrilRegistry는 공급자 탐색을, FrilRemotion은 재사용 모션 제작을 담당합니다. 제품은 호환 리소스를 독립적으로 소비합니다.',
    roles: {
      frilassets: '제작',
      friladd: '배포',
      frilcraft: '조합',
      frilregistry: '탐색',
      frilremotion: '모션',
    },
  },
};
