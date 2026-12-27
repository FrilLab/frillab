import type { Locale } from './content';

type Localized = Record<Locale, string>;
export type Category =
  | 'ecosystem'
  | 'tools'
  | 'products'
  | 'spatial'
  | 'engineering';
export type StoreKind = 'chromeWebStore' | 'vsCodeMarketplace' | 'npm';
export type Project = {
  id: string;
  name: string;
  category: Category;
  description: Localized;
  repository?: string;
  store?: {
    kind: StoreKind;
    url: string;
  };
};
const github = 'https://github.com/FrilLab/';
function project(
  id: string,
  name: string,
  category: Category,
  en: string,
  ko: string,
  extra?: Pick<Project, 'store'>,
): Project {
  return {
    id,
    name,
    category,
    description: { en, ko },
    repository: github + id,
    ...extra,
  };
}
// Public disclosure allowlist. Never derive repository URLs for private products.
export const projects: Project[] = [
  project(
    'frilassets',
    'FrilAssets',
    'ecosystem',
    'Reviewed reusable models, images, materials and environments.',
    '검토된 재사용 모델, 이미지, 재질 및 환경 에셋.',
  ),
  project(
    'friladd',
    'FrilAdd',
    'ecosystem',
    'Verified source and asset distribution CLI.',
    '검증된 소스·에셋 배포 명령줄 도구.',
    {
      store: { kind: 'npm', url: 'https://www.npmjs.com/package/friladd' },
    },
  ),
  project(
    'frilcraft',
    'FrilCraft',
    'ecosystem',
    'Reusable web components and interactive scenes.',
    '재사용 웹 컴포넌트와 인터랙티브 장면.',
  ),
  project(
    'frilregistry',
    'FrilRegistry',
    'ecosystem',
    'Reviewed provider discovery and verification.',
    '검토된 공급자 탐색 및 검증.',
  ),
  project(
    'frilremotion',
    'FrilRemotion',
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
  },
  project(
    'frillens',
    'FrilLens',
    'tools',
    'Discover, inspect and export web assets and rendering resources locally.',
    '웹 에셋과 렌더링 리소스를 로컬에서 탐색·검사·내보내기.',
    {
      store: {
        kind: 'chromeWebStore',
        url: 'https://chromewebstore.google.com/detail/jhjcpojifknlphdkfehdmjlbejgfpdkn',
      },
    },
  ),
  project(
    'frilsub',
    'FrilSub',
    'tools',
    'Detect, extract and edit web video subtitles locally.',
    '웹 영상 자막을 로컬에서 탐색·추출·편집.',
    {
      store: {
        kind: 'chromeWebStore',
        url: 'https://chromewebstore.google.com/detail/frilsub/nnakjafaekccmdndoalljpedkmcmkhfe',
      },
    },
  ),
  project(
    'frilvault',
    'FrilVault',
    'tools',
    'Local-first workspace knowledge and source-anchored notes.',
    '로컬 우선 작업공간 지식 관리 및 소스 위치 기반 노트.',
    {
      store: {
        kind: 'vsCodeMarketplace',
        url: 'https://marketplace.visualstudio.com/items?itemName=frillab.frilvault',
      },
    },
  ),
  project(
    'dustfril',
    'DustFril',
    'tools',
    'Development artifact analysis and cleanup; macOS distribution is under construction.',
    '개발 산출물 분석 및 정리. macOS 배포 준비 중.',
  ),
  project(
    'frilume',
    'Frilume',
    'tools',
    'Responsive Tistory blog skin.',
    '반응형 티스토리 블로그 스킨.',
  ),
  project(
    'frilday',
    'FrilDay',
    'products',
    'Timer-first time planning and review.',
    '타이머 중심의 시간 계획 및 회고.',
  ),
  project(
    'copc-adapter',
    'COPC Adapter',
    'spatial',
    'Stream and visualize COPC point clouds.',
    'COPC 포인트 클라우드 스트리밍 및 시각화.',
    {
      store: { kind: 'npm', url: 'https://www.npmjs.com/package/@frillab/copc-adapter' },
    },
  ),
  project(
    'copc-tiles',
    'COPC Tiles',
    'spatial',
    'Create standard 3D Tiles content from COPC sources.',
    'COPC 소스로 표준 3D Tiles 콘텐츠 생성.',
    {
      store: { kind: 'npm', url: 'https://www.npmjs.com/package/@frillab/copc-tiles' },
    },
  ),
  project(
    'copc-tiles-validate',
    'COPC Tiles Validate',
    'spatial',
    'Structural validation of local 3D Tiles assets.',
    '로컬 3D Tiles 에셋 구조 검증.',
    {
      store: { kind: 'npm', url: 'https://www.npmjs.com/package/@frillab/copc-tiles-validate' },
    },
  ),
  project(
    'Engineering-Standard',
    'Engineering Standard',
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
    github: 'GitHub',
    chromeWebStore: 'Chrome Web Store',
    vsCodeMarketplace: 'VS Code Marketplace',
    npm: 'npm',
  },
  ko: {
    github: 'GitHub',
    chromeWebStore: 'Chrome 웹 스토어',
    vsCodeMarketplace: 'VS Code 마켓플레이스',
    npm: 'npm',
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
