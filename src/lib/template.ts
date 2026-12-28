export const escapeAttribute = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');

/** Fills a Vite-built HTML shell. Replacement functions keep `$` in content literal. */
export function fillTemplate(
  template: string,
  page: { lang: string; title: string; description: string; head: string[]; body: string },
) {
  return template
    .replace('<html lang="en">', () => '<html lang="' + page.lang + '">')
    .replace(/<title>.*?<\/title>/, () => '<title>' + escapeAttribute(page.title) + '</title>')
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
      () => '<meta name="description" content="' + escapeAttribute(page.description) + '" />',
    )
    .replace('</head>', () => page.head.join('\n') + '\n</head>')
    .replace('<div id="root"></div>', () => '<div id="root">' + page.body + '</div>');
}
