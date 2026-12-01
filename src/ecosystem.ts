import type { Locale } from "./content";

type Localized = Record<Locale, string>;
const org = "https://github.com/FrilLab";
export const sources = {
  assets: org + "/frilassets/blob/daa28348c53e1db8c612ab655d282e0d54c93352/registry/public/assets.json",
  directory: org + "/frilregistry/blob/9730a6d6bec6ee8c26380ce71f382f46fa5935/registries.json",
  directoryEndpoint: "https://registry.frillab.com/registries.json",
  reviewedManifest: org + "/frilcraft/blob/a5e57a4cda0a12c4dcce906ea98d20a94f1346a5/registry.json",
  craftSource: org + "/frilcraft/blob/2d2fbcc96d6706dd90c9fde67af4303512197054/registry.json",
  addRelease: org + "/friladd/releases/tag/v0.2.3",
  addGuide: org + "/friladd/blob/v0.2.3/docs/public-registry.md",
  providerGuide: org + "/frilregistry/blob/main/docs/provider-authoring.md",
};

export type Stage = { name: string; role: Localized; description: Localized; href: string };
export const stages: Stage[] = [
  { name: "FrilAssets", role: {en:"Create",ko:"제작"}, description: {en:"Models, materials, textures, images and environments. Reviewed asset files can be released under CC0.",ko:"모델, 재질, 텍스처, 이미지와 환경 에셋을 제작합니다. 검토된 에셋 파일은 CC0로 공개할 수 있습니다."}, href: org + "/frilassets" },
  { name: "FrilAdd", role: {en:"Distribute",ko:"배포"}, description: {en:"Inspect and copy declared source or asset files into your project, with digest verification and optional lifecycle management.",ko:"선언된 소스와 에셋 파일을 검증하고 프로젝트에 복사합니다. 선택적으로 설치 파일의 수명주기를 관리합니다."}, href: org + "/friladd" },
  { name: "FrilCraft", role: {en:"Compose",ko:"조합"}, description: {en:"Reusable React components and interactive scenes, with a local playground and source distribution.",ko:"재사용 가능한 React 컴포넌트와 인터랙티브 장면을 개발하며 로컬 플레이그라운드와 소스 배포를 제공합니다."}, href: org + "/frilcraft" },
];
export const consumers = [
  {name:"FrilStudio",href:"https://studio.frillab.com",description:{en:"Digital invitations and interactive event experiences.",ko:"디지털 초대장과 인터랙티브 행사 경험."}},
  {name:"FrilRemotion",href:org+"/frilremotion",description:{en:"Early-stage reusable motion and video source library.",ko:"초기 개발 단계의 재사용 모션·영상 소스 라이브러리."}},
  {name:"Your project",description:{en:"Websites, applications or games that use compatible resources.",ko:"호환되는 리소스를 활용하는 웹사이트, 앱 또는 게임."}},
] satisfies {name:string;href?:string;description:Localized}[];

export type Resource = { id: string; name: string; description: Localized; href: string; kind: "component" | "asset"; availability: "reviewed" | "source" };
/** Curated snapshot, not a live mirror. Update evidence and entries together. */
export const snapshot = {
  date: "2026-12-01",
  resources: [
    {id:"envelope-reveal",name:"Envelope Reveal",description:{en:"Accessible envelope reveal in React and Tailwind CSS.",ko:"React와 Tailwind CSS로 구현한 접근성 있는 봉투 열기 인터랙션."},href:sources.reviewedManifest,kind:"component",availability:"reviewed"},
    {id:"wedding-journey",name:"Wedding Journey",description:{en:"Layered illustrated invitation scene. Present in the source registry; not in the reviewed directory revision.",ko:"일러스트 레이어로 구성한 초대 장면. 소스 레지스트리에는 있으나 승인된 디렉터리 리비전에는 없습니다."},href:sources.craftSource,kind:"component",availability:"source"},
  ] as Resource[],
  assetCount: 0,
  providerCount: 1,
};
export const portalCopy = {
  en: {
    hero:"A connected ecosystem of assets, source components and developer tools. Build independently, share what works.",
    path:"The creation path", pathIntro:"From reusable resources to independent products. FrilAdd is a development-time tool, not a runtime dependency.",
    discovery:"Discovery & trust", registry:"FrilRegistry maintains a reviewed provider directory. Independent registries can be used without admission.", providerDirectory:"Provider directory", authorGuide:"Author a provider",
    output:"Build", outputIntro:"Use FrilAdd again to bring compatible resources into downstream projects. Direct asset installation is also possible.",
    resources:"Resources", resourcesIntro:"Explore a reviewed snapshot of the ecosystem, with source-only items clearly separated from admitted resources.",
    all:"All resources", components:"Components", assets:"Assets", filterLabel:"Filter resources",
    reviewed:"Reviewed directory", sourceOnly:"Source registry only", resourceSource:"View source manifest", empty:"No released assets in the public catalog at the reviewed revision.", noMatches:"No matching resources.", catalog:"Asset catalog", snapshot:"Snapshot", evidence:"Directory evidence", live:"Current directory JSON",
    install:"Try the distribution workflow", installIntro:"Install FrilAdd from the v0.2.3 release first. Inspect the item, preview the installation, then copy its declared files.", release:"FrilAdd release", guide:"CLI guide", installNote:"Run from a project directory. Review code, dependencies and licenses before installing. FrilAdd does not install npm dependencies.",
    tools:"Developer tools", toolsIntro:"Independent utilities and open-source engineering projects.",
    studioVisit:"Visit FrilStudio",
  },
  ko: {
    hero:"에셋, 소스 컴포넌트, 개발 도구가 연결되는 생태계입니다. 독립적으로 만들고, 검증한 리소스를 공유합니다.",
    path:"제작 흐름", pathIntro:"재사용 리소스에서 독립적인 제품까지. FrilAdd는 개발 시점의 도구이며 런타임 의존성이 아닙니다.",
    discovery:"탐색과 검증", registry:"FrilRegistry는 검토된 공급자 디렉터리를 관리합니다. 독립 레지스트리는 디렉터리 등록 없이도 사용할 수 있습니다.", providerDirectory:"공급자 디렉터리", authorGuide:"공급자 제작 안내",
    output:"제품 제작", outputIntro:"FrilAdd로 호환되는 리소스를 다시 설치해 제품을 제작합니다. 에셋을 직접 설치하는 방식도 가능합니다.",
    resources:"리소스", resourcesIntro:"검토 시점의 생태계 리소스를 탐색합니다. 소스에만 있는 항목과 승인된 리소스를 구분합니다.",
    all:"전체 리소스", components:"컴포넌트", assets:"에셋", filterLabel:"리소스 필터",
    reviewed:"디렉터리 승인", sourceOnly:"소스 레지스트리 전용", resourceSource:"소스 매니페스트 보기", empty:"검토한 리비전의 공식 공개 카탈로그에 등록된 에셋이 아직 없습니다.", noMatches:"일치하는 리소스가 없습니다.", catalog:"에셋 카탈로그", snapshot:"검토 시점", evidence:"디렉터리 근거", live:"현재 디렉터리 JSON",
    install:"배포 흐름 체험하기", installIntro:"v0.2.3 릴리스에서 FrilAdd를 먼저 설치하세요. 항목을 확인하고 설치 계획을 미리 본 뒤 선언된 파일을 복사합니다.", release:"FrilAdd 릴리스", guide:"CLI 안내", installNote:"프로젝트 디렉터리에서 실행하세요. 설치 전 코드, 의존성, 라이선스를 검토해야 합니다. FrilAdd는 npm 의존성을 설치하지 않습니다.",
    tools:"개발 도구", toolsIntro:"독립적인 유틸리티와 오픈소스 엔지니어링 프로젝트.",
    studioVisit:"FrilStudio 방문",
  },
} satisfies Record<Locale, Record<string,string>>;
