import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { directoryCopy, getProject, projects, type Category, type Project } from "../projects";
import { stages, portalCopy, sources } from "../ecosystem";
import type { Locale } from "../content";

function Arrow() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 12 12 4M4 4h8v8"/></svg>;
}
export function ProjectLinks({project,locale}:{project:Project;locale:Locale}) {
  const t=directoryCopy[locale];
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
    <a href={project.site} aria-label={project.name+" — "+t.visit+" ("+t[project.siteStatus]+")"} className="inline-flex min-h-11 items-center gap-1.5 break-all text-sm font-medium underline decoration-border underline-offset-4 hover:decoration-current">{new URL(project.site).hostname}<Arrow/></a>
    {project.repository&&<a href={project.repository} aria-label={project.name+" — "+t.github} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline decoration-border underline-offset-4 hover:decoration-current">{t.github}<Arrow/></a>}
  </div>;
}

const stepIds=["frilassets","friladd","frilcraft","frilregistry","frilremotion","frilstudio"] as const;
export function WorkflowExplorer({locale}:{locale:Locale}) {
  const t=directoryCopy[locale],p=portalCopy[locale];
  const [active,setActive]=useState<(typeof stepIds)[number]>("frilassets");
  const selected=getProject(active);
  const roles=[
    stages[0].role[locale],stages[1].role[locale],stages[2].role[locale],p.discovery,
    locale==="ko"?"영상 제작":"Motion",p.output,
  ];
  const detail=active==="frilregistry"?p.registry:stages.find(s=>s.name===selected.name)?.description[locale]??selected.description[locale];
  const reference=active==="frilassets"?{href:sources.assets,label:p.catalog}:active==="friladd"?{href:sources.addGuide,label:p.guide}:active==="frilcraft"?{href:"#resources",label:p.resources}:active==="frilregistry"?{href:sources.directoryEndpoint,label:p.providerDirectory}:null;
  return <div>
    <h3 className="text-xl font-semibold tracking-tight">{t.workflow}</h3>
    <p className="mt-2 text-sm text-muted-foreground">{t.workflowHint}</p>
    <div role="group" aria-label={t.workflow} className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {stepIds.map((id,i)=><Button key={id} type="button" variant="outline" aria-pressed={active===id} aria-controls="workflow-detail" onClick={()=>setActive(id)} className="workflow-step h-auto min-h-24 flex-col items-start justify-start gap-2 whitespace-normal rounded-sm p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
        <span className="text-xs font-normal opacity-80">{roles[i]}</span><span className="break-words font-semibold">{getProject(id).name}</span>
      </Button>)}
    </div>
    <div className="workflow-rail mt-4 grid grid-cols-6 gap-2" aria-hidden="true">{stepIds.map(id=><span key={id} data-selected={active===id} className="h-1 bg-border transition-colors duration-300 data-[selected=true]:bg-primary"/>)}</div>
    <div id="workflow-detail" className="mt-3 border-y border-border py-7" aria-live="polite">
      <div key={active} className="workflow-enter grid gap-5 md:grid-cols-[1fr_2fr]">
        <div><p className="mb-2 text-xs text-muted-foreground">{roles[stepIds.indexOf(active)]}</p><h4 className="text-3xl font-semibold tracking-tight">{selected.name}</h4><p className="mt-2 text-xs text-muted-foreground">{t[selected.siteStatus]}</p></div>
        <div><p className="max-w-2xl leading-relaxed text-muted-foreground">{detail}</p><ProjectLinks project={selected} locale={locale}/>{reference&&<a className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-4" href={reference.href}>{reference.label}<Arrow/></a>}</div>
      </div>
    </div>
    <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{p.registry} {p.outputIntro}</p>
  </div>;
}

const filters=["all","ecosystem","products","tools","spatial","engineering"] as const;
export function ProjectDirectory({locale}:{locale:Locale}) {
  const t=directoryCopy[locale];
  const [query,setQuery]=useState("");
  const [category,setCategory]=useState<Category|"all">("all");
  const term=query.trim().toLowerCase();
  const visible=projects.filter(p=>(category==="all"||p.category===category)&&(!term||[p.id,p.name,p.description.en,p.description.ko,p.site].some(v=>v.toLowerCase().includes(term))));
  return <div>
    <div className="grid gap-4 border-b border-border pb-5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1"><label htmlFor="project-search" className="mb-2 block text-sm font-medium">{t.search}</label><Input id="project-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="FrilAssets, COPC, ..." /></div>
        {query&&<Button type="button" variant="ghost" onClick={()=>setQuery("")}>{t.clear}</Button>}
      </div>
      <div role="group" aria-label={t.title} className="flex flex-wrap gap-2">{filters.map(id=><Button key={id} type="button" variant={category===id?"default":"outline"} aria-pressed={category===id} onClick={()=>setCategory(id)}>{t[id]}</Button>)}</div>
    </div>
    <p role="status" className="py-3 text-xs text-muted-foreground">{visible.length} {t.count}</p>
    <ul className="divide-y divide-border border-y border-border">{visible.map(project=><li key={project.id} className="project-row grid gap-2 py-5 transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.3fr)] md:items-center">
      <div><p className="mb-1 text-xs text-muted-foreground">{t[project.category]}</p><h3 className="text-xl font-semibold tracking-tight">{project.name}</h3></div>
      <p className="text-sm leading-relaxed text-muted-foreground">{project.description[locale]}</p>
      <div><p className="text-xs text-muted-foreground">{t[project.siteStatus]}</p><ProjectLinks project={project} locale={locale}/></div>
    </li>)}</ul>
    {!visible.length&&<p className="py-8 text-sm text-muted-foreground">{t.noResults}</p>}
  </div>;
}

const commands="friladd info frilcraft/envelope-reveal\nfriladd add frilcraft/envelope-reveal --dry-run\nfriladd add frilcraft/envelope-reveal";
export function InstallCommands({locale}:{locale:Locale}) {
  const t=directoryCopy[locale],p=portalCopy[locale];
  const [status,setStatus]=useState<"idle"|"copied"|"failed">("idle");
  async function copyCommands() {
    try { await navigator.clipboard.writeText(commands); setStatus("copied"); }
    catch { setStatus("failed"); }
  }
  return <div>
    <div className="flex items-center justify-between gap-3 border border-b-0 border-border px-3 py-1"><span className="font-mono text-xs text-muted-foreground">friladd</span><Button type="button" variant="ghost" onClick={()=>void copyCommands()}>{status==="copied"?t.copied:t.copy}</Button></div>
    <pre className="overflow-x-auto border border-border bg-muted p-4 text-sm leading-7"><code>{commands}</code></pre>
    <p role="status" className="text-sm text-muted-foreground">{status==="failed"?t.copyFailed:status==="copied"?t.copied:""}</p>
    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{p.installNote}</p>
  </div>;
}
