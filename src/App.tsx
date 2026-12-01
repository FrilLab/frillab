import { Button } from "./components/ui/button";
import { copy, ecosystem, links, openSource, type Locale } from "./content";

function Arrow() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 12 12 4M4 4h8v8" /></svg>;
}

function ProjectList({ projects, locale }: { projects: typeof ecosystem; locale: Locale }) {
  return <ul className="divide-y divide-border border-y border-border">
    {projects.map(project => <li key={project.name}>
      <a href={project.href} className="group grid gap-2 py-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] sm:items-center">
        <span className="text-xl font-semibold tracking-tight">{project.name}</span>
        <span className="text-muted-foreground">{project.description[locale]}</span>
        <span className="hidden sm:block text-muted-foreground group-hover:text-foreground"><Arrow /></span>
      </a>
    </li>)}
  </ul>;
}

export function App({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const nav = [["products",t.products],["ecosystem",t.ecosystem],["open-source",t.openSource],["engineering",t.engineering]];
  return <>
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-background focus:p-4">{t.skip}</a>
    <header className="border-b border-border">
      <div className="shell flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5">
        <a href={locale === "ko" ? "/ko" : "/"} className="text-xl font-bold tracking-tight">FrilLab</a>
        <nav aria-label={locale === "ko" ? "주 메뉴" : "Main navigation"} className="order-3 flex w-full flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground md:order-none md:w-auto">
          {nav.map(([id,label]) => <a key={id} href={"#"+id} className="hover:text-foreground">{label}</a>)}
        </nav>
        <div className="flex items-center gap-4 text-sm">
          <a href={locale === "ko" ? "/" : "/ko"} hrefLang={locale === "ko" ? "en" : "ko"} lang={locale === "ko" ? "en" : "ko"}>{t.lang}</a>
          <a href={links.github} className="flex items-center gap-1">{t.github}<Arrow /></a>
        </div>
      </div>
    </header>
    <main id="main" className="shell">
      <section className="border-b border-border py-20 sm:py-28 lg:py-36">
        <p className="mb-6 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">Build. Experiment. Evolve.</p>
        <h1 className="max-w-5xl text-[clamp(3rem,9vw,7.5rem)] font-semibold leading-[0.98] tracking-[-0.065em]">Free. Frictionless.<br/>Lab.</h1>
        <p className="mt-8 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{t.hero}</p>
        <Button asChild className="mt-8"><a href="#ecosystem">{t.browse}<Arrow /></a></Button>
      </section>
      <section id="products" className="section">
        <SectionHeading index="01" title={t.products} intro={t.productIntro}/>
        <div className="flex flex-wrap items-end justify-between gap-6 border-y border-border py-8">
          <div><h3 className="text-3xl font-semibold tracking-tight">FrilStudio</h3><p className="mt-2 text-muted-foreground">{t.studio}</p></div>
          <Button asChild variant="outline"><a href={links.studio}>{t.visit}<Arrow /></a></Button>
        </div>
      </section>
      <section id="ecosystem" className="section">
        <SectionHeading index="02" title={t.ecosystem} intro={t.ecosystemIntro}/>
        <ProjectList projects={ecosystem} locale={locale}/>
      </section>
      <section id="open-source" className="section">
        <SectionHeading index="03" title={t.openSource} intro={t.openIntro}/>
        <ProjectList projects={openSource} locale={locale}/>
      </section>
      <section id="engineering" className="section">
        <SectionHeading index="04" title={t.engineering} intro={t.engineeringIntro}/>
        <p className="max-w-3xl text-2xl leading-snug tracking-tight sm:text-3xl">{t.philosophy}</p>
        <div className="mt-8 flex flex-wrap gap-x-6 gap-y-4 text-sm font-medium">
          {([[links.standards,t.standards],[links.contributing,t.contributing],[links.security,t.security],[links.support,t.support]]).map(([href,label]) => <a key={href} href={href} className="flex items-center gap-2 underline-offset-4 hover:underline">{label}<Arrow /></a>)}
        </div>
      </section>
    </main>
    <footer className="border-t border-border">
      <div className="shell flex flex-wrap justify-between gap-4 py-8 text-sm text-muted-foreground"><span>FrilLab — Build. Experiment. Evolve.</span><a href={links.github}>GitHub / FrilLab</a></div>
    </footer>
  </>;
}

function SectionHeading({ index, title, intro }: { index: string; title: string; intro: string }) {
  return <div className="mb-9"><p className="mb-3 text-xs font-medium tracking-widest text-muted-foreground">{index}</p><h2 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h2><p className="mt-3 max-w-xl leading-relaxed text-muted-foreground">{intro}</p></div>;
}
