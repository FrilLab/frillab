import { useRef } from 'react';
import packageInfo from '../package.json';
import { Hero } from './components/hero';
import { SectionMark } from './components/section-mark';
import { useSiteMotion } from './lib/use-site-motion';
import { copy, links, type Locale } from './content';
import {
  WorkflowExplorer,
  ProjectGroup,
  ProjectLinks,
} from './components/project-explorer';
import { getProject, sectionCopy } from './projects';

function Arrow() {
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

function TextLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      className="project-link inline-flex items-center gap-2 font-medium underline decoration-border underline-offset-4 hover:decoration-current">
      {children}
      <Arrow />
    </a>
  );
}

export function App({ locale }: { locale: Locale }) {
  const mainRef = useRef<HTMLElement>(null);
  useSiteMotion(mainRef);
  const t = copy[locale];
  const s = sectionCopy[locale];
  const nav = [
    ['ecosystem', t.ecosystem],
    ['copc', s.copc],
    ['tools', s.tools],
    ['products', t.products],
    ['engineering', t.engineering],
  ];
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-background focus:p-4">
        {t.skip}
      </a>
      <header className="border-b border-border fixed top-0 z-20 w-full bg-background/80 backdrop-blur-sm">
        <div className="shell flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
          <a
            href={locale === 'ko' ? '/ko' : '/'}
            className="brand-wordmark text-xl font-bold tracking-tight"
            aria-label="FrilLab">
            <span className="brand-fril">Fril</span>
            <span className="brand-lab">Lab</span>
          </a>
          <div className="flex items-center gap-4 text-sm">
            <a
              href={locale === 'ko' ? '/' : '/ko'}
              hrefLang={locale === 'ko' ? 'en' : 'ko'}
              lang={locale === 'ko' ? 'en' : 'ko'}>
              {t.lang}
            </a>
            <a
              href={links.github}
              className="project-link flex items-center gap-1">
              {t.github}
              <Arrow />
            </a>
          </div>
        </div>
      </header>
      <main id="main" ref={mainRef} className="shell">
        <Hero locale={locale} />
        <section id="ecosystem" className="section">
          <SectionHeading
            index="01"
            mark="ecosystem"
            title={t.ecosystem}
            intro={s.ecosystemIntro}
          />
          <WorkflowExplorer locale={locale} />
        </section>
        <section id="copc" className="section">
          <SectionHeading
            index="02"
            mark="copc"
            title={s.copc}
            intro={s.copcIntro}
          />
          <ProjectGroup category="spatial" locale={locale} />
        </section>
        <section id="tools" className="section">
          <span id="open-source" aria-hidden="true" className="block" />
          <SectionHeading
            index="03"
            mark="tools"
            title={s.tools}
            intro={s.toolsIntro}
          />
          <ProjectGroup category="tools" locale={locale} />
        </section>
        <section id="products" className="section">
          <SectionHeading
            index="04"
            mark="products"
            title={t.products}
            intro={t.productIntro}
          />
          <ProjectGroup category="products" locale={locale} />
        </section>
        <section id="engineering" className="section">
          <SectionHeading
            index="05"
            mark="engineering"
            title={t.engineering}
            intro={t.engineeringIntro}
          />
          <p
            data-scroll-reveal
            className="max-w-3xl text-2xl leading-snug tracking-tight sm:text-3xl">
            {t.philosophy}
          </p>
          <div data-scroll-reveal className="mt-5 border-y border-border py-3">
            <h3 className="text-xl font-semibold">{t.standards}</h3>
            <ProjectLinks
              project={getProject('Engineering-Standard')}
              locale={locale}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3 text-sm">
            {[
              [links.contributing, t.contributing],
              [links.security, t.security],
              [links.support, t.support],
            ].map(([href, label]) => (
              <TextLink key={href} href={href}>
                {label}
              </TextLink>
            ))}
          </div>
        </section>
      </main>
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
    </>
  );
}

function SectionHeading({
  index,
  title,
  intro,
  mark,
}: {
  index: string;
  title: string;
  intro: string;
  mark: 'ecosystem' | 'copc' | 'tools' | 'products' | 'engineering';
}) {
  return (
    <div className="section-heading">
      <div data-scroll-reveal className="min-w-0">
        <p className="mb-2 font-mono text-xs text-muted-foreground">{index}</p>
        <h2 className="text-3xl font-semibold tracking-tight sm:text-5xl">
          {title}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {intro}
        </p>
      </div>
      <SectionMark kind={mark} />
    </div>
  );
}
