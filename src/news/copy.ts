import type { Category, License, NewsLocale, Topic } from '../../news/schema';

type Copy = {
  /** Name of the language itself, for language links. */
  language: string;
  skip: string;
  github: string;
  title: string;
  description: string;
  rss: string;
  categories: Record<Category, string>;
  topic: string;
  topics: Record<Topic, string>;
  category: string;
  all: string;
  search: string;
  results: string;
  noResults: string;
  searchFailed: string;
  empty: string;
  newer: string;
  older: string;
  page: string;
  tagged: string;
  contents: string;
  sources: string;
  accessed: string;
  related: string;
  adjacent: string;
  share: string;
  copy: string;
  copied: string;
  playVideo: string;
  videoNotice: string;
  captions: string;
  transcript: string;
  updated: string;
  aiAssisted: string;
  license: string;
  /** `name` for the editor, `text` below the article. */
  licenses: Record<License, { name: string; text: string }>;
};

export const newsCopy: Record<NewsLocale, Copy> = {
  en: {
    language: 'English',
    skip: 'Skip to content',
    github: 'GitHub',
    title: 'News',
    description: 'News, engineering notes, videos and releases from FrilLab.',
    rss: 'RSS',
    categories: { news: 'News', engineering: 'Engineering', video: 'Video', release: 'Release' },
    topic: 'Topic',
    topics: { ai: 'AI', security: 'Security', devtools: 'DevTools', cloud: 'Cloud', 'open-source': 'Open Source' },
    category: 'Category',
    all: 'All',
    search: 'Search',
    results: 'Search results',
    noResults: 'No matching posts.',
    searchFailed: 'Search is not available right now.',
    empty: 'No posts in English yet.',
    newer: 'Newer',
    older: 'Older',
    page: 'Page',
    tagged: 'Tag',
    contents: 'Contents',
    sources: 'Sources',
    accessed: 'accessed',
    related: 'Related',
    adjacent: 'More posts',
    share: 'Share',
    copy: 'Copy',
    copied: 'Copied',
    playVideo: 'Play video',
    videoNotice: 'Playing connects to YouTube.',
    captions: 'Captions',
    transcript: 'Transcript',
    updated: 'Updated',
    aiAssisted: 'Drafted with AI assistance and reviewed by a person before publishing.',
    license: 'License',
    licenses: {
      'CC0-1.0': { name: 'Free to use (CC0)', text: 'You may use this text freely, without credit.' },
      'CC-BY-4.0': { name: 'Free with credit (CC BY 4.0)', text: 'You may use this text freely if you name the source.' },
      'all-rights-reserved': { name: 'All rights reserved', text: 'Do not republish this text without permission.' },
    },
  },
  ko: {
    language: '한국어',
    skip: '본문으로 이동',
    github: 'GitHub',
    title: '뉴스',
    description: 'FrilLab의 뉴스, 기술 글, 영상, 릴리스를 전합니다.',
    rss: 'RSS',
    categories: { news: '뉴스', engineering: '기술 글', video: '영상', release: '릴리스' },
    topic: '토픽',
    topics: { ai: 'AI', security: '보안', devtools: '개발 도구', cloud: '클라우드', 'open-source': '오픈소스' },
    category: '카테고리',
    all: '전체',
    search: '검색',
    results: '검색 결과',
    noResults: '일치하는 글이 없습니다.',
    searchFailed: '지금은 검색할 수 없습니다.',
    empty: '아직 한국어로 발행된 글이 없습니다.',
    newer: '이후 글',
    older: '이전 글',
    page: '페이지',
    tagged: '태그',
    contents: '목차',
    sources: '출처',
    accessed: '확인일',
    related: '관련 글',
    adjacent: '이어지는 글',
    share: '공유',
    copy: '복사',
    copied: '복사됨',
    playVideo: '영상 재생',
    videoNotice: '재생하면 YouTube에 연결됩니다.',
    captions: '자막',
    transcript: '스크립트',
    updated: '수정',
    aiAssisted: 'AI의 도움으로 초안을 작성하고, 발행 전에 사람이 검토했습니다.',
    license: '라이선스',
    licenses: {
      'CC0-1.0': { name: '자유 이용 (CC0)', text: '이 글의 본문은 출처 표시 없이 자유롭게 사용할 수 있습니다.' },
      'CC-BY-4.0': { name: '출처 표시 (CC BY 4.0)', text: '이 글의 본문은 출처를 표시하면 자유롭게 사용할 수 있습니다.' },
      'all-rights-reserved': { name: '모든 권리 보유', text: '이 글의 본문은 허락 없이 전재할 수 없습니다.' },
    },
  },
  ja: {
    language: '日本語',
    skip: '本文へ移動',
    github: 'GitHub',
    title: 'ニュース',
    description: 'FrilLabのお知らせ、技術記事、動画、リリース情報をお届けします。',
    rss: 'RSS',
    categories: { news: 'ニュース', engineering: '技術記事', video: '動画', release: 'リリース' },
    topic: 'トピック',
    topics: { ai: 'AI', security: 'セキュリティ', devtools: '開発ツール', cloud: 'クラウド', 'open-source': 'オープンソース' },
    category: 'カテゴリー',
    all: 'すべて',
    search: '検索',
    results: '検索結果',
    noResults: '一致する記事はありません。',
    searchFailed: '現在、検索できません。',
    empty: '日本語の記事はまだありません。',
    newer: '新しい記事',
    older: '過去の記事',
    page: 'ページ',
    tagged: 'タグ',
    contents: '目次',
    sources: '出典',
    accessed: '確認日',
    related: '関連記事',
    adjacent: '前後の記事',
    share: '共有',
    copy: 'コピー',
    copied: 'コピーしました',
    playVideo: '動画を再生',
    videoNotice: '再生するとYouTubeに接続します。',
    captions: '字幕',
    transcript: '文字起こし',
    updated: '更新',
    aiAssisted: 'AIの支援で下書きを作成し、公開前に人が確認しました。',
    license: 'ライセンス',
    licenses: {
      'CC0-1.0': { name: '自由に利用可 (CC0)', text: 'この記事の本文は、出典を示さずに自由に利用できます。' },
      'CC-BY-4.0': { name: '出典の表示 (CC BY 4.0)', text: 'この記事の本文は、出典を示せば自由に利用できます。' },
      'all-rights-reserved': { name: '無断転載禁止', text: 'この記事の本文の無断転載を禁じます。' },
    },
  },
};

export const newsHome = (locale: NewsLocale) => (locale === 'en' ? '/news' : `/${locale}/news`);
/** The homepage exists in English and Korean. */
export const siteHome = (locale: NewsLocale) => (locale === 'ko' ? '/ko' : '/');
/** Dates follow FrilLab's own time zone, so every build prints the same day. */
export const formatDate = (iso: string, locale: NewsLocale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: locale === 'en' ? 'medium' : 'long', timeZone: 'Asia/Seoul' }).format(new Date(iso));
