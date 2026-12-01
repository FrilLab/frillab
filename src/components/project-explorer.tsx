import { useState } from 'react';
import { Button } from './ui/button';
import {
  directoryCopy,
  sectionCopy,
  projects,
  type Category,
  type Project,
} from '../projects';
import type { Locale } from '../content';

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
export function ProjectLinks({
  project,
  locale,
}: {
  project: Project;
  locale: Locale;
}) {
  const t = directoryCopy[locale];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {project.site && (
        <a
          href={project.site}
          aria-label={
            project.name + ' — ' + t.visit + ' (' + t[project.siteStatus] + ')'
          }
          className="project-link relative z-10 inline-flex min-h-11 items-center gap-1.5 break-all text-sm font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current">
          {new URL(project.site).hostname}
          <Arrow />
        </a>
      )}
      {project.repository && (
        <a
          href={project.repository}
          aria-label={project.name + ' — ' + t.github}
          className="project-link relative z-10 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current">
          {t.github}
          <Arrow />
        </a>
      )}
    </div>
  );
}

export function WorkflowExplorer({ locale }: { locale: Locale }) {
  const t = directoryCopy[locale],
    s = sectionCopy[locale];
  const ecosystem = projects.filter((p) => p.category === 'ecosystem');
  const [active, setActive] = useState('frilassets');
  const selected = ecosystem.find((p) => p.id === active) ?? ecosystem[0];
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">{s.workflowHint}</p>
      <div className="grid gap-5 border-y border-border py-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <ul aria-label={s.workflow} className="divide-y divide-border">
          {ecosystem.map((project, i) => (
            <li
              key={project.id}
              data-scroll-reveal
              data-active={active === project.id}
              className="workflow-row relative isolate flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5 transition-colors">
              <Button
                type="button"
                variant="ghost"
                aria-pressed={active === project.id}
                aria-controls="workflow-detail"
                onClick={() => setActive(project.id)}
                className="workflow-step h-auto justify-start gap-3 rounded-none bg-transparent px-0 py-3 text-left text-inherit hover:bg-transparent after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-[-3px]">
                <span className="workflow-number font-mono text-xs opacity-70">
                  0{i + 1}
                </span>
                <span className="project-name font-semibold">
                  {project.name}
                </span>
              </Button>
              <ProjectLinks project={project} locale={locale} />
            </li>
          ))}
        </ul>
        <div
          id="workflow-detail"
          aria-live="polite"
          className="min-w-0 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-3">
          <div key={selected.id} className="workflow-enter">
            <p className="mb-3 text-xs font-medium text-muted-foreground">
              {s.roles[selected.id as keyof typeof s.roles]}
            </p>
            <h3 className="text-3xl font-semibold tracking-tight">
              {selected.name}
            </h3>
            <p className="mt-4 leading-relaxed text-muted-foreground">
              {selected.description[locale]}
            </p>
            {selected.siteStatus && (
              <p className="mt-4 text-xs text-muted-foreground">
                {t[selected.siteStatus]}
              </p>
            )}
          </div>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        {s.workflowNote}
      </p>
    </div>
  );
}

export function ProjectGroup({
  locale,
  category,
}: {
  locale: Locale;
  category: Category;
}) {
  const t = directoryCopy[locale];
  const group = projects.filter((p) => p.category === category);
  return (
    <ul className="divide-y divide-border border-y border-border">
      {group.map((project) => (
        <li
          key={project.id}
          data-scroll-reveal
          className="project-row relative grid gap-2 px-3 py-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)_auto] md:items-center">
          <h3 className="project-name text-lg font-semibold tracking-tight">
            {project.name}
          </h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {project.description[locale]}
          </p>
          <div className="md:justify-self-end">
            {project.siteStatus === 'planned' && (
              <p className="text-xs text-muted-foreground">
                {t[project.siteStatus]}
              </p>
            )}
            <ProjectLinks project={project} locale={locale} />
          </div>
        </li>
      ))}
    </ul>
  );
}
