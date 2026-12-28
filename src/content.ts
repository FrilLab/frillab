export type Locale = 'en' | 'ko';
export const newsHref = (locale: Locale) => (locale === 'ko' ? '/ko/news' : '/news');
const github = 'https://github.com/FrilLab';
export const links = {
  github,
  standards: github + '/Engineering-Standard',
  contributing: github + '/.github/blob/main/CONTRIBUTING.md',
  security: github + '/.github/blob/main/SECURITY.md',
  support: github + '/.github/blob/main/SUPPORT.md',
};
export const copy = {
  en: {
    title: 'FrilLab — Free. Frictionless. Lab.',
    description:
      'FrilLab is a Free & Frictionless Lab for software creation. Explore our products, reusable resources, open-source projects and engineering principles.',
    skip: 'Skip to content',
    products: 'Products',
    ecosystem: 'Ecosystem',
    openSource: 'Open source',
    engineering: 'Engineering',
    hero: 'An independent software lab.',
    browse: 'Explore the ecosystem',
    productIntro: 'Software built for people.',
    ecosystemIntro:
      'Reusable resources, connected through shared tools and distribution.',
    openIntro: 'Explore our public development projects.',
    philosophy:
      'Function first. Visual restraint. Consistent, accessible and adaptable interfaces.',
    engineeringIntro:
      'Build with clarity. Experiment with purpose. Evolve through shared knowledge.',
    standards: 'Engineering Standard',
    contributing: 'Contributing',
    security: 'Security reporting',
    support: 'Support',
    github: 'GitHub',
    lang: '한국어',
    news: 'News',
    readNews: 'Read the news',
    newsIntro:
      'Security, AI, developer tools and cloud: what happened and what to do.',
    allNews: 'All news',
  },
  ko: {
    title: 'FrilLab — 자유롭고 마찰 없는 소프트웨어 연구소',
    description:
      'FrilLab의 제품, 재사용 가능한 리소스, 오픈소스 프로젝트 및 개발 원칙을 만나보세요.',
    skip: '본문으로 이동',
    products: '제품',
    ecosystem: '생태계',
    openSource: '오픈소스',
    engineering: '엔지니어링',
    hero: '독립적인 소프트웨어 연구소.',
    browse: '생태계 살펴보기',
    productIntro: '사람을 위한 소프트웨어.',
    ecosystemIntro: '공통 도구와 배포 체계로 연결되는 재사용 리소스.',
    openIntro: '공개 개발 프로젝트를 살펴보세요.',
    philosophy:
      '기능 우선. 절제된 시각 표현. 일관되고 접근 가능하며 유연한 인터페이스.',
    engineeringIntro:
      '명확하게 만들고, 목적을 가지고 실험하며, 지식을 공유하며 발전합니다.',
    standards: '엔지니어링 표준',
    contributing: '기여 안내',
    security: '보안 취약점 신고',
    support: '지원',
    github: 'GitHub',
    lang: 'English',
    news: '뉴스',
    readNews: '뉴스 보기',
    newsIntro:
      '보안, AI, 개발 도구, 클라우드 소식과 지금 할 일을 정리합니다.',
    allNews: '뉴스 전체 보기',
  },
} satisfies Record<Locale, Record<string, string>>;
