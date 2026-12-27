import type { Category, NewsLocale } from '../../news/schema';

type Copy = {
  /** Name of the language itself, for language links. */
  language: string;
  skip: string;
  github: string;
  title: string;
  description: string;
  rss: string;
  categories: Record<Category, string>;
  all: string;
  search: string;
  results: string;
  noResults: string;
  empty: string;
  newer: string;
  older: string;
  page: string;
  tagged: string;
  contents: string;
  sources: string;
  accessed: string;
  related: string;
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
    all: 'All',
    search: 'Search',
    results: 'Search results',
    noResults: 'No matching posts.',
    empty: 'No posts in English yet.',
    newer: 'Newer',
    older: 'Older',
    page: 'Page',
    tagged: 'Tag',
    contents: 'Contents',
    sources: 'Sources',
    accessed: 'accessed',
    related: 'Related',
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
  },
  ko: {
    language: '한국어',
    skip: '본문으로 이동',
    github: 'GitHub',
    title: '소식',
    description: 'FrilLab의 소식, 기술 이야기, 영상, 릴리스를 전합니다.',
    rss: 'RSS',
    categories: { news: '소식', engineering: '엔지니어링', video: '영상', release: '릴리스' },
    all: '전체',
    search: '검색',
    results: '검색 결과',
    noResults: '일치하는 글이 없습니다.',
    empty: '아직 한국어로 발행된 글이 없습니다.',
    newer: '이후 글',
    older: '이전 글',
    page: '페이지',
    tagged: '태그',
    contents: '목차',
    sources: '출처',
    accessed: '확인일',
    related: '관련 글',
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
  },
  ja: {
    language: '日本語',
    skip: '本文へ移動',
    github: 'GitHub',
    title: 'ニュース',
    description: 'FrilLabのお知らせ、技術記事、動画、リリース情報をお届けします。',
    rss: 'RSS',
    categories: { news: 'お知らせ', engineering: 'エンジニアリング', video: '動画', release: 'リリース' },
    all: 'すべて',
    search: '検索',
    results: '検索結果',
    noResults: '一致する記事はありません。',
    empty: '日本語の記事はまだありません。',
    newer: '新しい記事',
    older: '過去の記事',
    page: 'ページ',
    tagged: 'タグ',
    contents: '目次',
    sources: '出典',
    accessed: '確認日',
    related: '関連記事',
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
  },
};

export const newsHome = (locale: NewsLocale) => (locale === 'en' ? '/news' : `/${locale}/news`);
/** The homepage exists in English and Korean. */
export const siteHome = (locale: NewsLocale) => (locale === 'ko' ? '/ko' : '/');
/** Dates follow FrilLab's own time zone, so every build prints the same day. */
export const formatDate = (iso: string, locale: NewsLocale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: locale === 'en' ? 'medium' : 'long', timeZone: 'Asia/Seoul' }).format(new Date(iso));
