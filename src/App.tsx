import { useRef } from "react";
import packageInfo from "../package.json";
import { Hero } from "./components/hero";
import { useSiteMotion } from "./lib/use-site-motion";
import { copy, links, type Locale } from "./content";
import { WorkflowExplorer, ProjectGroup, ProjectLinks } from "./components/project-explorer";
import { getProject, sectionCopy } from "./projects";

function Arrow() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 12 12 4M4 4h8v8" /></svg>;
}
function TextLink({href,children}: {href:string;children:React.ReactNode}) {
  return <a href={href} className="inline-flex items-center gap-2 font-medium underline decoration-border underline-offset-4 hover:decoration-current">{children}<Arrow /></a>;
}

export function App({ locale }: { locale: Locale }) {
  const mainRef = useRef<HTMLElement>(null);
  useSiteMotion(mainRef);
  const t = copy[locale];
  const s = sectionCopy[locale];
  const nav = [["ecosystem",t.ecosystem],["copc",s.copc],["tools",s.tools],["products",t.products],["engineering",t.engineering]];
  return <>
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-background focus:p-4">{t.skip}</a>
    <header className="border-b border-border">
      <div className="shell flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
        <a href={locale === "ko" ? "/ko" : "/"} className="text-xl font-bold tracking-tight">FrilLab</a>
        <nav aria-label={locale === "ko" ? "주 메뉴" : "Main navigation"} className="order-3 flex w-full flex-wrap gap-x-5 gap-y-3 text-sm text-muted-foreground lg:order-none lg:w-auto">
          {nav.map(([id,label]) => <a key={id} href={"#"+id} className="hover:text-foreground">{label}</a>)}
        </nav>
        <div className="flex items-center gap-4 text-sm">
          <a href={locale === "ko" ? "/" : "/ko"} hrefLang={locale === "ko" ? "en" : "ko"} lang={locale === "ko" ? "en" : "ko"}>{t.lang}</a>
          <a href={links.github} className="flex items-center gap-1">{t.github}<Arrow /></a>
        </div>
      </div>
    </header>
    <main id="main" ref={mainRef} className="shell">
      <Hero locale={locale}/>
      <section id="ecosystem" className="section">
        <SectionHeading index="01" title={t.ecosystem} intro={s.ecosystemIntro}/>
        <WorkflowExplorer locale={locale}/>
      </section>
      <section id="copc" className="section">
        <SectionHeading index="02" title={s.copc} intro={s.copcIntro}/>
        <ProjectGroup category="spatial" locale={locale}/>
      </section>
      <section id="tools" className="section">
        <span id="open-source" aria-hidden="true" className="block"/>
        <SectionHeading index="03" title={s.tools} intro={s.toolsIntro}/>
        <ProjectGroup category="tools" locale={locale}/>
      </section>
      <section id="products" className="section">
        <SectionHeading index="04" title={t.products} intro={t.productIntro}/>
        <ProjectGroup category="products" locale={locale}/>
      </section>
      <section id="engineering" className="section">
        <SectionHeading index="05" title={t.engineering} intro={t.engineeringIntro}/>
        <p data-scroll-reveal className="max-w-3xl text-2xl leading-snug tracking-tight sm:text-3xl">{t.philosophy}</p>
        <div data-scroll-reveal className="mt-8 border-y border-border py-5">
          <h3 className="text-xl font-semibold">{t.standards}</h3>
          <ProjectLinks project={getProject("Engineering-Standard")} locale={locale}/>
        </div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-4 text-sm">
          {([[links.contributing,t.contributing],[links.security,t.security],[links.support,t.support]]).map(([href,label]) => <TextLink key={href} href={href}>{label}</TextLink>)}
        </div>
      </section>
    </main>
    <footer className="border-t border-border">
      <div className="shell grid gap-6 py-8 text-sm text-muted-foreground sm:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <p className="font-medium text-foreground">FrilLab</p>
          <p>Build. Experiment. Evolve.</p>
          <a href="mailto:support@frillab.com" className="inline-flex min-h-11 items-center underline decoration-border underline-offset-4 hover:decoration-current">support@frillab.com</a>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <span data-site-version className="font-mono text-xs">{(locale==="ko"?"버전":"Version")+" v"+packageInfo.version}</span>
          <a className="hover:text-foreground" href={links.github+"/frillab/releases"}>{locale==="ko"?"릴리스 기록":"Release history"}</a>
          <a className="hover:text-foreground" href={links.github}>GitHub / FrilLab</a>
          <a className="hover:text-foreground" href={links.github+"/frillab"}>{locale==="ko"?"웹사이트 소스":"Website source"}</a>
        </div>
      </div>
    </footer>
  </>;
}

function SectionHeading({ index, title, intro }: { index: string; title: string; intro: string }) {
  return <div data-scroll-reveal className="mb-9"><p className="mb-3 font-mono text-xs text-muted-foreground">{index}</p><h2 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h2><p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{intro}</p></div>;
}
