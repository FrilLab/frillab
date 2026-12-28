# Architecture

Browser → Cloudflare edge → static assets in dist/

- Vite bundles React and Tailwind.
- scripts/prerender.tsx renders both locales to HTML at build time; React hydrates the existing markup.
- English lives at /, Korean at /ko. Sections use native fragment links; no client router is needed.
- src/content.ts contains the common bilingual copy; src/projects.ts is the reviewed service and public repository directory.
- src/components/ui contains source-owned shadcn components.
- public/_redirects defines exact, temporary redirects to approved destinations; no user-controlled destinations.
- public/_headers defines security headers and immutable caching for hashed assets.
- Unknown URLs return 404, not an SPA fallback.
- The static deployment, Worker `frillab`, has no script, authentication, API, database or analytics.
- News is served by the Worker `frillab-admin` from D1 and R2, on the routes `/news*`, `/ko/news*`, `/ja/news*`, `/sitemap*` and `/media/*`. Pages are complete HTML; a small script adds search, copying and video.
- The same Worker is the News admin at `cms.frillab.com`, behind Cloudflare Access. Publishing changes D1 and R2 and clears the cache. It never touches this repository or a deployment. See [News operations](NEWS.md).
- This repository contains only the website. Asset production, resource installation, video rendering and news automation belong elsewhere; see [project responsibilities](ECOSYSTEM.md#project-responsibilities).

Add a project only when public disclosure is approved. Publish verified public GitHub links only; leave FrilStudio unlinked and add service website destinations individually after deployment and reachability are verified. Keep private implementation and credentials out of the static bundle. For interactive features, prefer native HTML or small React components; add new dependencies only when justified.

Direct dependencies are pinned. The initial lockfile was derived from the FrilStudio lockfile; the Wrangler dependency graph was subsequently aligned with FrilRegistry's checked-in lockfile. CI must verify npm ci; if the resolver still rejects the reconstructed lockfile, regenerate it with npm install under Node 24, inspect the diff, and commit it before merging. Do not bypass npm ci.

Project groups and bilingual roles are defined in `src/projects.ts`. See [Ecosystem portal](ECOSYSTEM.md) for source-of-truth boundaries. Ecosystem selection uses local React state and source-owned shadcn/ui controls; all destinations and the initial detail are prerendered. Resource catalogs and install guidance belong to the individual services. No remote fetches or runtime services are required on these pages. GSAP is pinned and bundled locally; motion is dynamically imported in a client effect and scoped with matchMedia cleanup. CSSOM property changes do not require loosening the Content-Security-Policy. Verify motion under deployed headers. The footer reads package.json version during prerender and client bundling; bump the package and lockfile version as part of releases. A version label is a build identifier, not proof that a GitHub release exists.

TypeScript 7.0.2 provides the compiler (`tsc --noEmit`); Oxlint 1.94.0 provides independent syntax linting and React Hooks validation. `.oxlintrc.json` defines correctness and focused rules; do not assume exact parity with ESLint. Type-aware linting via the optional oxlint-tsgolint backend is not enabled; the separate compiler gate is mandatory. Keep npm ci, audit, typecheck, build, tests and deploy dry-run mandatory. The lockfile uses TypeScript native package metadata from FrilCraft and the Oxlint package and platform bindings from a public npm lockfile; CI must confirm installation on Node 24. Do not bypass peer or lifecycle-script checks.
