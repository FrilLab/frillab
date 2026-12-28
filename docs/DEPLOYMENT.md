# Cloudflare deployment

This page covers the homepage and project pages: Workers Static Assets, not an application Worker or a reverse proxy. News and its admin are another Worker, deployed separately; see [News on Cloudflare](NEWS_CLOUDFLARE.md). The production custom domain target is frillab.com. Do not modify studio.frillab.com.

## Recommended: Cloudflare Workers Builds

1. Confirm the frillab.com zone is active in the intended Cloudflare account and there is no conflicting apex DNS record or Worker custom domain.
2. Open Workers & Pages → Create application → connect a Git repository. Grant the Cloudflare GitHub app access to FrilLab/frillab only as appropriate.
3. Select main as production branch, root directory /, Worker name frillab and Node.js 24 (NODE_VERSION=24).
4. Build command: npm run audit:security && npm run check (Workers Builds installs dependencies automatically; use npm ci if automatic install is disabled). Deploy command: npm run deploy.
5. Disable automatic preview deployment until a separate preview domain is deliberately configured. Review the checked-in wrangler.jsonc custom domain before the initial deployment.
6. Confirm the custom domain in Settings → Domains & Routes; Cloudflare provisions DNS and TLS. Do not remove existing DNS records without reviewing their purpose.
7. Verify the URLs and headers below.

Alternative: from a trusted local checkout run npm ci, npm run check, npm run deploy:dry-run, npx --no-install wrangler login, npm run deploy. Use an account with deployment and zone permissions. No runtime environment variables are needed. Do not use both automatic deployment systems simultaneously.

## Smoke test

```sh
curl -I https://frillab.com/
curl -I https://frillab.com/ko
curl -I https://frillab.com/news
curl -I https://frillab.com/studio
curl -I https://frillab.com/github
curl -I https://frillab.com/this-page-does-not-exist
curl -fsS https://frillab.com/sitemap.xml
```

Expected (`/news` and `/sitemap.xml` come from the News Worker): 200, 200, 200, 404 (Studio is not yet linked), 302 to GitHub, 404, valid sitemap. Inspect the Strict-Transport-Security, Content-Security-Policy, keyboard focus, mobile layout and both system color schemes. Confirm public GitHub destination links work; add Studio and other service websites only after their public deployment is verified. Roll back via Cloudflare deployment history if needed.

GitHub Actions validates only; it has no Cloudflare token or production deployment permissions. The Cloudflare account connection, initial deploy, DNS and public endpoint checks must be completed by an authorized operator.

## Deployment security

Keep Git integration scoped to this repository, production on protected main, preview builds disabled until isolated, and build/runtime secrets empty. Never deploy from untrusted pull requests. Verify the production headers with curl and the security checklist in [SECURITY.md](SECURITY.md). HSTS deliberately omits includeSubDomains and preload because sibling applications have independent deployment lifecycles.
