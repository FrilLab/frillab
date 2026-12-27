import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { App } from '../src/App';
import { copy, type Locale } from '../src/content';
import { buildNews } from './build-news';
import { escapeAttribute as escape, fillTemplate } from './template';

const out = process.env.SITE_OUT_DIR ?? 'dist';
const template = await readFile(join(out, 'index.html'), 'utf8');
for (const locale of ['en', 'ko'] as const satisfies readonly Locale[]) {
  const path = locale === 'en' ? '/' : '/ko';
  const url = 'https://frillab.com' + path;
  const t = copy[locale];
  const html = fillTemplate(template, {
    lang: locale,
    title: t.title,
    description: t.description,
    head: [
      '<link rel="canonical" href="' + url + '" />',
      '<link rel="alternate" hreflang="en" href="https://frillab.com/" />',
      '<link rel="alternate" hreflang="ko" href="https://frillab.com/ko" />',
      '<link rel="alternate" hreflang="x-default" href="https://frillab.com/" />',
      '<meta property="og:title" content="' + escape(t.title) + '" />',
      '<meta property="og:description" content="' + escape(t.description) + '" />',
      '<meta property="og:url" content="' + url + '" />',
      '<meta property="og:locale" content="' +
        (locale === 'en' ? 'en_US' : 'ko_KR') +
        '" />',
      '<meta name="twitter:card" content="summary" />',
    ],
    body: renderToString(<App locale={locale} />),
  });
  if (!html.includes('<h1')) throw new Error('Prerender failed: ' + locale);
  if (locale === 'ko') await mkdir(join(out, 'ko'), { recursive: true });
  await writeFile(join(out, locale === 'en' ? 'index.html' : 'ko.html'), html);
}
const { articles, drafts } = await buildNews({
  out,
  content: process.env.NEWS_CONTENT_DIR ?? 'content',
  mediaBase: process.env.MEDIA_PUBLIC_BASE_URL || '/media',
});
console.log(`News: ${articles} published, ${drafts} not published`);
