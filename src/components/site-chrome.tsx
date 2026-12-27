import packageInfo from '../../package.json';
import { links } from '../content';

export function Arrow() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4">
      <path d="M4 12 12 4M4 4h8v8" />
    </svg>
  );
}

export function SiteHeader({
  skip,
  home,
  news,
  languages,
  github,
}: {
  skip: string;
  home: string;
  news: { href: string; label: string; current?: boolean };
  languages: { href: string; lang: string; label: string }[];
  github: string;
}) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-background focus:p-4">
        {skip}
      </a>
      <header className="border-b border-border sticky top-0 z-20 w-full bg-background/80 backdrop-blur-sm">
        <div className="shell flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
          <a
            href={home}
            className="brand-wordmark text-xl font-bold tracking-tight"
            aria-label="FrilLab">
            <span className="brand-fril">Fril</span>
            <span className="brand-lab">Lab</span>
          </a>
          <div className="flex items-center gap-4 text-sm">
            <a
              href={news.href}
              aria-current={news.current ? 'page' : undefined}
              className="project-link">
              {news.label}
            </a>
            {languages.map(({ href, lang, label }) => (
              <a key={lang} href={href} hrefLang={lang} lang={lang}>
                {label}
              </a>
            ))}
            <a
              href={links.github}
              className="project-link flex items-center gap-1">
              {github}
              <Arrow />
            </a>
          </div>
        </div>
      </header>
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="shell flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-6 text-sm text-muted-foreground">
        <span
          className="brand-wordmark font-bold tracking-tight"
          aria-label="FrilLab">
          <span className="brand-fril">Fril</span>
          <span className="brand-lab">Lab</span>
        </span>
        <a href="mailto:support@frillab.com" className="project-link">
          support@frillab.com
        </a>
        <span data-site-version className="font-mono text-xs">
          {'Version v' + packageInfo.version}
        </span>
      </div>
    </footer>
  );
}
