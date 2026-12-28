import { useRef } from 'react';
import { Hero } from './components/hero';
import { LatestNews } from './components/latest-news';
import { SectionMark } from './components/section-mark';
import { Arrow, SiteFooter, SiteHeader } from './components/site-chrome';
import { useSiteMotion } from './lib/use-site-motion';
import { copy, links, newsHref, type Locale } from './content';
import {
  WorkflowExplorer,
  ProjectGroup,
  ProjectRow,
} from './components/project-explorer';
import { getProject, sectionCopy } from './projects';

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
  return (
    <>
      <SiteHeader
        skip={t.skip}
        home={locale === 'ko' ? '/ko' : '/'}
        news={{ href: newsHref(locale), label: t.news }}
        languages={[
          locale === 'ko'
            ? { href: '/', lang: 'en', label: t.lang }
            : { href: '/ko', lang: 'ko', label: t.lang },
        ]}
        github={t.github}
      />
      <main id="main" ref={mainRef} className="shell">
        <Hero locale={locale} />
        <section id="news" className="section">
          <SectionHeading
            index="01"
            mark="news"
            title={t.news}
            intro={t.newsIntro}
          />
          <LatestNews locale={locale} />
        </section>
        <section id="ecosystem" className="section">
          <SectionHeading
            index="02"
            mark="ecosystem"
            title={t.ecosystem}
            intro={s.ecosystemIntro}
          />
          <WorkflowExplorer locale={locale} />
        </section>
        <section id="copc" className="section">
          <SectionHeading
            index="03"
            mark="copc"
            title={s.copc}
            intro={s.copcIntro}
          />
          <ProjectGroup category="spatial" locale={locale} />
        </section>
        <section id="tools" className="section">
          <span id="open-source" aria-hidden="true" className="block" />
          <SectionHeading
            index="04"
            mark="tools"
            title={s.tools}
            intro={s.toolsIntro}
          />
          <ProjectGroup category="tools" locale={locale} />
        </section>
        <section id="products" className="section">
          <SectionHeading
            index="05"
            mark="products"
            title={t.products}
            intro={t.productIntro}
          />
          <ProjectGroup category="products" locale={locale} />
        </section>
        <section id="engineering" className="section">
          <SectionHeading
            index="06"
            mark="engineering"
            title={t.engineering}
            intro={t.engineeringIntro}
          />
          <p
            data-scroll-reveal
            className="max-w-3xl text-2xl leading-snug tracking-tight sm:text-3xl">
            {t.philosophy}
          </p>
          <div className="mt-5 border-y border-border">
            <ProjectRow
              as="div"
              project={getProject('Engineering-Standard')}
              title={t.standards}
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
      <SiteFooter />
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
  mark: 'news' | 'ecosystem' | 'copc' | 'tools' | 'products' | 'engineering';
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
