import { useState } from "react";
import { Button } from "./components/ui/button";
import { copy, links, openSource, type Locale } from "./content";
import { consumers, portalCopy, snapshot, sources, stages } from "./ecosystem";

function Arrow() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 12 12 4M4 4h8v8" /></svg>;
}
function TextLink({href,children}: {href:string;children:React.ReactNode}) {
  return <a href={href} className="inline-flex items-center gap-2 font-medium underline decoration-border underline-offset-4 hover:decoration-current">{children}<Arrow /></a>;
}

export function App({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const p = portalCopy[locale];
  const nav = [["ecosystem",t.ecosystem],["resources",p.resources],["products",t.products],["open-source",p.tools],["engineering",t.engineering]];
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
    <main id="main" className="shell">
      <section className="border-b border-border py-16 sm:py-24 lg:py-28">
        <p className="mb-6 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">Build. Experiment. Evolve.</p>
        <h1 className="max-w-5xl text-[clamp(3rem,9vw,7.5rem)] font-semibold leading-[0.98] tracking-[-0.065em]">Free. Frictionless.<br/>Lab.</h1>
        <p className="mt-8 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{p.hero}</p>
        <Button asChild className="mt-8"><a href="#ecosystem">{t.browse}</a></Button>
      </section>
      <section id="ecosystem" className="section">
        <SectionHeading index="01" title={t.ecosystem} intro={p.pathIntro}/>
        <h3 className="sr-only">{p.path}</h3>
        <ol className="grid border-y border-border md:grid-cols-3 md:divide-x md:divide-border">
          {stages.map((stage,i)=><li key={stage.name} className="flex flex-col gap-3 border-b border-border py-6 last:border-b-0 md:border-b-0 md:px-6 md:first:pl-0 md:last:pr-0">
            <span className="font-mono text-xs text-muted-foreground">0{i+1} / {stage.role[locale]}</span>
            <h4 className="text-2xl font-semibold tracking-tight"><TextLink href={stage.href}>{stage.name}</TextLink></h4>
            <p className="leading-relaxed text-muted-foreground">{stage.description[locale]}</p>
          </li>)}
        </ol>
        <aside className="grid gap-4 border-b border-border py-7 sm:grid-cols-[1fr_2fr]">
          <div><p className="mb-2 text-xs text-muted-foreground">{p.discovery}</p><h3 className="text-2xl font-semibold tracking-tight">FrilRegistry</h3></div>
          <div><p className="max-w-2xl leading-relaxed text-muted-foreground">{p.registry}</p><div className="mt-3 flex flex-wrap gap-x-5 gap-y-3 text-sm"><TextLink href={sources.directoryEndpoint}>{p.providerDirectory}</TextLink><TextLink href={sources.providerGuide}>{p.authorGuide}</TextLink></div></div>
        </aside>
        <div className="mt-9">
          <h3 className="text-2xl font-semibold tracking-tight">{p.output}</h3>
          <p className="mt-2 max-w-2xl text-muted-foreground">{p.outputIntro}</p>
          <ul className="mt-5 grid gap-6 border-b border-border pb-6 md:grid-cols-3">
            {consumers.map(c=><li key={c.name}><h4 className="font-semibold">{ "href" in c && c.href ? <TextLink href={c.href}>{c.name}</TextLink> : locale === "ko" ? "나의 프로젝트" : c.name }</h4><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{c.description[locale]}</p></li>)}
          </ul>
        </div>
      </section>
      <section id="resources" className="section">
        <SectionHeading index="02" title={p.resources} intro={p.resourcesIntro}/>
        <ResourceExplorer locale={locale}/>
        <div className="mt-12 grid gap-6 border-t border-border pt-8 md:grid-cols-2">
          <div><h3 className="text-2xl font-semibold tracking-tight">{p.install}</h3><p className="mt-3 max-w-md leading-relaxed text-muted-foreground">{p.installIntro}</p><div className="mt-4 flex flex-wrap gap-x-5 gap-y-3 text-sm"><TextLink href={sources.addRelease}>{p.release}</TextLink><TextLink href={sources.addGuide}>{p.guide}</TextLink></div></div>
          <div><pre className="overflow-x-auto border border-border bg-muted p-4 text-sm leading-7"><code>{"friladd info frilcraft/envelope-reveal\nfriladd add frilcraft/envelope-reveal --dry-run\nfriladd add frilcraft/envelope-reveal"}</code></pre><p className="mt-3 text-sm leading-relaxed text-muted-foreground">{p.installNote}</p></div>
        </div>
      </section>
      <section id="products" className="section">
        <SectionHeading index="03" title={t.products} intro={t.productIntro}/>
        <div className="flex flex-wrap items-end justify-between gap-6 border-y border-border py-8">
          <div><h3 className="text-3xl font-semibold tracking-tight">FrilStudio</h3><p className="mt-2 text-muted-foreground">{t.studio}</p></div>
          <Button asChild variant="outline"><a href={links.studio}>{p.studioVisit}<Arrow /></a></Button>
        </div>
      </section>
      <section id="open-source" className="section">
        <SectionHeading index="04" title={p.tools} intro={p.toolsIntro}/>
        <ul className="divide-y divide-border border-y border-border">
          {[
            {name:"FrilLens",href:links.github+"/frillens",description:{en:"Frontend rendering resource inspector — early scaffold, capture capabilities planned.",ko:"프론트엔드 렌더링 리소스 검사 도구 — 초기 개발 단계, 캡처 기능은 계획 중."}},
            ...openSource.map(project=>project.name==="FrilSub"?{...project,description:{en:"Detect, extract and edit web video subtitles locally.",ko:"웹 영상 자막을 로컬에서 탐색·추출·편집합니다."}}:project),
          ].map(project=><li key={project.name}><a href={project.href} className="group grid gap-2 py-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] sm:items-center">
            <span className="text-xl font-semibold tracking-tight">{project.name}</span><span className="text-muted-foreground">{project.description[locale]}</span><span className="hidden text-muted-foreground group-hover:text-foreground sm:block"><Arrow /></span>
          </a></li>)}
        </ul>
      </section>
      <section id="engineering" className="section">
        <SectionHeading index="05" title={t.engineering} intro={t.engineeringIntro}/>
        <p className="max-w-3xl text-2xl leading-snug tracking-tight sm:text-3xl">{t.philosophy}</p>
        <div className="mt-8 flex flex-wrap gap-x-6 gap-y-4 text-sm">
          {([[links.standards,t.standards],[links.contributing,t.contributing],[links.security,t.security],[links.support,t.support]]).map(([href,label]) => <TextLink key={href} href={href}>{label}</TextLink>)}
        </div>
      </section>
    </main>
    <footer className="border-t border-border">
      <div className="shell flex flex-wrap justify-between gap-4 py-8 text-sm text-muted-foreground"><span>FrilLab — Build. Experiment. Evolve.</span><a href={links.github}>GitHub / FrilLab</a></div>
    </footer>
  </>;
}

function ResourceExplorer({locale}:{locale:Locale}) {
  const p=portalCopy[locale];
  const [filter,setFilter]=useState<"all"|"component"|"asset">("all");
  const options = [["all",p.all],["component",p.components],["asset",p.assets]] as const;
  const visible=snapshot.resources.filter(r=>filter==="all"||r.kind===filter);
  return <div>
    <div role="group" aria-label={p.filterLabel} className="flex flex-wrap gap-2 border-b border-border pb-4">
      {options.map(([id,label])=><button key={id} type="button" aria-pressed={filter===id} onClick={()=>setFilter(id)} className="min-h-11 rounded border border-border px-4 py-2 text-sm font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2">{label}</button>)}
    </div>
    <div aria-live="polite">
      <ul className="divide-y divide-border">
        {visible.map(r=><li key={r.id} className="grid gap-3 border-border py-6 md:grid-cols-[1fr_1.5fr_auto] md:items-center">
          <div><p className="mb-1 text-xs text-muted-foreground">{r.kind==="component"?p.components:p.assets} / {r.availability==="reviewed"?p.reviewed:p.sourceOnly}</p><h3 className="text-xl font-semibold tracking-tight">{r.name}</h3></div>
          <p className="text-muted-foreground">{r.description[locale]}</p><span className="text-sm"><TextLink href={r.href}>{p.resourceSource}</TextLink></span>
        </li>)}
      </ul>
      {(filter==="all"||filter==="asset")&&snapshot.assetCount===0&&<div className="border-t border-border py-6"><h3 className="font-semibold">FrilAssets</h3><p className="my-2 text-sm text-muted-foreground">{p.empty}</p><TextLink href={sources.assets}>{p.catalog}</TextLink></div>}
      {visible.length===0&&filter==="component"&&<p className="py-6 text-muted-foreground">{p.noMatches}</p>}
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-4 text-xs text-muted-foreground"><span>{p.snapshot}: <time dateTime={snapshot.date}>{snapshot.date}</time></span><TextLink href={sources.directory}>{p.evidence}</TextLink><TextLink href={sources.directoryEndpoint}>{p.live}</TextLink></div>
  </div>;
}

function SectionHeading({ index, title, intro }: { index: string; title: string; intro: string }) {
  return <div className="mb-9"><p className="mb-3 font-mono text-xs text-muted-foreground">{index}</p><h2 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h2><p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{intro}</p></div>;
}
