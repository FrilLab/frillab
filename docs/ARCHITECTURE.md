# Architecture

Browser → Cloudflare edge → static assets in dist/

- Vite bundles React and Tailwind.
- scripts/prerender.tsx renders both locales to HTML at build time; React hydrates the existing markup.
- English lives at /, Korean at /ko. Sections use native fragment links; no client router is needed.
- src/content.ts is the reviewed public project directory and bilingual copy.
- src/components/ui contains source-owned shadcn components.
- public/_redirects defines exact, temporary redirects to approved destinations; no user-controlled destinations.
- public/_headers defines security headers and immutable caching for hashed assets.
- Unknown URLs return 404, not an SPA fallback.
- No runtime Worker script, authentication, API, database, R2 or analytics.

Add a project only when public disclosure is approved and its destination verified. Keep private implementation and credentials out of the static bundle. For interactive features, prefer native HTML or small React components; add new dependencies only when justified.

The initial lockfile is a subset derived from FrilStudio's checked-in npm lockfile, with direct versions pinned. Verify npm ci in CI and regenerate with npm install if npm's dependency resolver reports a mismatch.
