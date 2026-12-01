export type Locale = "en" | "ko";
type Copy = Record<Locale, string>;
type Project = { name: string; href: string; description: Copy };
const github = "https://github.com/FrilLab";
export const links = {
  github,
  studio: "https://studio.frillab.com",
  standards: github + "/Engineering-Standard",
  contributing: github + "/.github/blob/main/CONTRIBUTING.md",
  security: github + "/.github/blob/main/SECURITY.md",
  support: github + "/.github/blob/main/SUPPORT.md",
};
export const ecosystem: Project[] = [
  { name: "FrilAssets", href: github + "/frilassets", description: { en: "Reusable digital assets.", ko: "재사용 가능한 디지털 에셋." } },
  { name: "FrilCraft", href: github + "/frilcraft", description: { en: "Reusable components and interactions.", ko: "재사용 가능한 컴포넌트와 인터랙션." } },
  { name: "FrilAdd", href: github + "/friladd", description: { en: "Source and asset distribution CLI.", ko: "소스와 에셋 배포를 위한 명령줄 도구." } },
  { name: "FrilRegistry", href: github + "/frilregistry", description: { en: "Provider discovery and authoring documentation.", ko: "공급자 탐색 및 제작 문서." } },
  { name: "FrilRemotion", href: github + "/frilremotion", description: { en: "Video production and integration tools.", ko: "영상 제작 및 통합 도구." } },
];
export const openSource: Project[] = [
  { name: "COPC Adapter", href: github + "/copc-adapter", description: { en: "COPC development project.", ko: "COPC 개발 프로젝트." } },
  { name: "COPC Tiles", href: github + "/copc-tiles", description: { en: "COPC tiles development project.", ko: "COPC 타일 개발 프로젝트." } },
  { name: "COPC Tiles Validate", href: github + "/copc-tiles-validate", description: { en: "COPC tiles validation project.", ko: "COPC 타일 검증 프로젝트." } },
  { name: "FrilSub", href: github + "/frilsub", description: { en: "An open-source FrilLab project.", ko: "FrilLab 오픈소스 프로젝트." } },
];
export const copy = {
  en: { title: "FrilLab — Free. Frictionless. Lab.", description: "FrilLab is a Free & Frictionless Lab for software creation. Explore our products, reusable resources, open-source projects and engineering principles.", skip: "Skip to content", products: "Products", ecosystem: "Ecosystem", openSource: "Open source", engineering: "Engineering", hero: "We build software, reusable resources and developer tools that make creation simpler.", browse: "Explore the ecosystem", productIntro: "Software built for people.", studio: "Digital invitations and interactive event experiences.", visit: "Visit FrilStudio", ecosystemIntro: "Reusable resources, connected through shared tools and distribution.", openIntro: "Explore our public development projects.", philosophy: "Function first. Visual restraint. Consistent, accessible and adaptable interfaces.", engineeringIntro: "Build with clarity. Experiment with purpose. Evolve through shared knowledge.", standards: "Engineering Standard", contributing: "Contributing", security: "Security reporting", support: "Support", github: "GitHub", lang: "한국어" },
  ko: { title: "FrilLab — 자유롭고 마찰 없는 소프트웨어 연구소", description: "FrilLab의 제품, 재사용 가능한 리소스, 오픈소스 프로젝트 및 개발 원칙을 만나보세요.", skip: "본문으로 이동", products: "제품", ecosystem: "생태계", openSource: "오픈소스", engineering: "엔지니어링", hero: "창작을 더 단순하게 만드는 소프트웨어, 재사용 리소스, 개발 도구를 만듭니다.", browse: "생태계 살펴보기", productIntro: "사람을 위한 소프트웨어.", studio: "디지털 초대장과 인터랙티브 행사 경험.", visit: "FrilStudio 방문", ecosystemIntro: "공통 도구와 배포 체계로 연결되는 재사용 리소스.", openIntro: "공개 개발 프로젝트를 살펴보세요.", philosophy: "기능 우선. 절제된 시각 표현. 일관되고 접근 가능하며 유연한 인터페이스.", engineeringIntro: "명확하게 만들고, 목적을 가지고 실험하며, 지식을 공유하며 발전합니다.", standards: "엔지니어링 표준", contributing: "기여 안내", security: "보안 취약점 신고", support: "지원", github: "GitHub", lang: "English" },
} satisfies Record<Locale, Record<string, string>>;
