import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { renderToString } from 'react-dom/server';
import { App } from '../src/App';
import { copy, type Locale } from '../src/content';

const template = await readFile('dist/index.html', 'utf8');
const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
for (const locale of ['en', 'ko'] as const satisfies readonly Locale[]) {
  const path = locale === 'en' ? '/' : '/ko';
  const url = 'https://frillab.com' + path;
  const t = copy[locale];
  const metadata = [
    '<link rel="canonical" href="' + url + '" />',
    '<link rel="alternate" hreflang="en" href="https://frillab.com/" />',
    '<link rel="alternate" hreflang="ko" href="https://frillab.com/ko" />',
    '<link rel="alternate" hreflang="x-default" href="https://frillab.com/" />',
    '<meta property="og:title" content="' + escape(t.title) + '" />',
    '<meta property="og:description" content="' +
      escape(t.description) +
      '" />',
    '<meta property="og:url" content="' + url + '" />',
    '<meta property="og:locale" content="' +
      (locale === 'en' ? 'en_US' : 'ko_KR') +
      '" />',
    '<meta name="twitter:card" content="summary" />',
  ].join('\n');
  const html = template
    .replace('<html lang="en">', '<html lang="' + locale + '">')
    .replace(/<title>.*?<\/title>/, '<title>' + escape(t.title) + '</title>')
    .replace(
      /<meta name="description" content="[^"]*"\s*\/?>/,
      '<meta name="description" content="' + escape(t.description) + '" />',
    )
    .replace('</head>', metadata + '\n</head>')
    .replace(
      '<div id="root"></div>',
      '<div id="root">' + renderToString(<App locale={locale} />) + '</div>',
    );
  if (!html.includes('<h1')) throw new Error('Prerender failed: ' + locale);
  if (locale === 'ko') await mkdir('dist/ko', { recursive: true });
  await writeFile(locale === 'en' ? 'dist/index.html' : 'dist/ko.html', html);
}
