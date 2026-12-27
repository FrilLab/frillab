# News on Cloudflare

Steps for an operator with access to the Cloudflare account and the GitHub organization. **None of this has been done.** Until then the admin does not exist in production, and `/news` works from the files in `content/`.

## Why there are no R2 API keys

The admin Worker reaches its bucket through a binding, so no `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` or endpoint exists that could leak. The bucket also gets **no public domain and no `r2.dev` URL**: it holds drafts, and a public domain exposes every object in it. The Worker serves `/media/<id>` and returns a file only after its article was published. Because pages and media share one origin, no CORS policy is needed.

## 1. Bucket

```sh
npx wrangler r2 bucket create frillab-media
npx wrangler r2 bucket dev-url get frillab-media     # must be disabled
npx wrangler r2 bucket domain list frillab-media     # must be empty
```

Do not add lifecycle rules that delete objects; the library tracks references itself.

## 2. Cloudflare Access

1. In Zero Trust, create a self-hosted application for `frillab.com/admin`. Do not include `/media`, which readers need.
2. Add an *Allow* policy with the exact email addresses of the administrators and require MFA. Choose a session of at most 24 hours.
3. Note the team name (`<team>.cloudflareaccess.com`) and the application's audience tag.

The Worker verifies the token again, so an administrator must be in both the policy and `ADMIN_EMAILS`. To sign out, open `/cdn-cgi/access/logout`.

## 3. GitHub token

Create a fine-grained token for **only** `FrilLab/frillab` with *Contents: read and write* and *Pull requests: read and write*, and an expiry date in your calendar. Prefer a machine account. The token cannot bypass the `main` ruleset, so publishing always passes the required checks. Reading check results needs no further permission while the repository is public.

## 4. Settings

| Name | Kind | Value |
|---|---|---|
| `GITHUB_TOKEN` | Secret | Token from step 3 |
| `ACCESS_TEAM` | Secret | Team name without the domain |
| `ACCESS_AUDIENCE` | Secret | Audience tag |
| `ADMIN_EMAILS` | Secret | Comma-separated addresses. Not in the repository, which is public |
| `AUTOMATION_CLIENT_IDS` | Secret, optional | Client IDs of Access service tokens |
| `AUTOMATION_ENABLED` | Variable | `false` until a tool is connected |
| `GITHUB_REPOSITORY`, `GITHUB_BRANCH`, `SITE_URL` | Variable | Set in `admin/wrangler.jsonc` |

```sh
npx wrangler secret put GITHUB_TOKEN --config admin/wrangler.jsonc     # and the others
npm run deploy:admin:dry-run
npm run deploy:admin
```

The admin is deployed by hand, separately from the public Worker `frillab`. Its routes `frillab.com/admin*` and `frillab.com/media/*` take precedence over the site's custom domain. Create the Access application first.

To connect a tool later: create an Access service token, add a *Service Auth* policy for it to the application, set `AUTOMATION_CLIENT_IDS` and set `AUTOMATION_ENABLED` to `true`.

## 5. Verify in production

- [ ] `curl -I https://frillab.com/admin/news` in a private window redirects to Access.
- [ ] `curl https://frillab.com/admin/api/articles` returns no data.
- [ ] An allowed account can sign in; another account cannot.
- [ ] Saving a draft and uploading an image works. `/media/<id>` of that image returns 404 in a private window.
- [ ] Publish a small article. The pull request passes its checks, merges, and the article becomes *Published*.
- [ ] The image now returns 200 with `cache-control: public, … immutable`; a second request shows a cache hit.
- [ ] Upload the largest PDF and SVG you expect. If the Worker log shows an exceeded CPU limit, the plan's limit is too low for them.
- [ ] Withdraw it. The page returns 404.
- [ ] `/`, `/ko`, `/news` and the redirects still behave as described in [Deployment](DEPLOYMENT.md).
- [ ] Workers Builds: only the project for `frillab` is connected to `main`.

## 6. Usage and cost

The library shows stored files and bytes. Requests and actual billing are visible only in Cloudflare: open *R2 → frillab-media → Metrics* and *Workers → frillab-admin → Metrics* monthly, and set a billing notification. Look up current prices and free limits at Cloudflare; this repository states none.

Requests grow with edge cache misses for media, dashboard visits (at least one list request per thousand objects), autosaves, and one status check every five seconds while publishing with a page open.

## Recovery

| Problem | Action |
|---|---|
| Admin answers 503 | A setting is missing; its name is in the Worker log |
| “Publishing” does not finish | Open the linked pull request. A failed check or a conflict resolves itself in the dashboard; otherwise close the pull request |
| Token leaked | Revoke it in GitHub, then set a new one. Look at recent pull requests |
| Bad admin release | `npx wrangler rollback --config admin/wrangler.jsonc` |
| Bucket lost | Published text is in Git. Drafts, history and media are not: keep a copy, for example with `rclone` and a temporary read-only token |
