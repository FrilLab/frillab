# News on Cloudflare

Steps for an operator. The repository cannot establish which resources have already been created in your account. Reuse existing resources if their configuration matches this guide; do not create duplicates. Until the admin is deployed, `/news` works from the published files in `content/`. The public site has its own guide: [Deployment](DEPLOYMENT.md).

You need: a Cloudflare role that may edit Workers, D1, R2, DNS and Zero Trust for the account with `frillab.com`; administrator rights on `FrilLab/frillab`; a local checkout with `npm ci` done and `npx wrangler login`.

Follow the order. Access comes before the first deployment, so the admin is never reachable without it. Use Node 24 and the repository lockfile. Confirm the logged-in Cloudflare account before creating any resources:

```sh
npm ci
npx wrangler login
npx wrangler whoami
```

## 1. Public site first

Merge and deploy the public site, and check that `https://frillab.com/news/manifest.json` answers. Publishing is confirmed against this file. The response must be JSON with an `articles` array, not the 404 page or a login page. Each entry has an ID and a 64-character SHA-256 content hash.

```sh
curl -fsS https://frillab.com/news/manifest.json
```

In Workers & Pages, confirm that the public Worker `frillab` is connected to `FrilLab/frillab` on `main`, not to the CMS. Do not replace the apex domain or Studio DNS records.

## 2. D1

```sh
npx wrangler d1 list
# Only if frillab-cms does not already exist:
npx wrangler d1 create frillab-cms
```

Put the printed ID into `database_id` in `admin/wrangler.jsonc`, replacing the zeros, and commit it. It is not a secret. Then create the tables:

```sh
npm run migrate:admin
npx wrangler d1 migrations list DB --remote --config admin/wrangler.jsonc     # nothing left to apply
```

## 3. R2

```sh
npx wrangler r2 bucket list
# Only if frillab-media does not already exist:
npx wrangler r2 bucket create frillab-media
npx wrangler r2 bucket dev-url get frillab-media     # must be disabled
npx wrangler r2 bucket domain list frillab-media     # must be empty
```

The bucket holds drafts, so it gets **no public domain and no `r2.dev` URL**. The Worker serves `/media/<id>` and returns a file only after its article was published. It reaches the bucket through a binding, so there are no R2 API keys and no CORS policy. Do not add lifecycle rules that delete objects.

## 4. Cloudflare Access

1. In Zero Trust → Access controls → Applications, create a self-hosted application (Add public hostname). Select `cms` under `frillab.com`; leave the path empty to protect the whole host.
2. Create an Allow policy with Include → Emails → your exact administrator email address. Do not use Everyone or Bypass. Choose a session of at most 24 hours. Configure an identity provider and enforce MFA using its supported method or Access independent MFA; an email one-time PIN alone is not MFA.
3. In Zero Trust Settings, note the team domain (`<team>.cloudflareaccess.com`, without the scheme). In the application details/configuration, copy its Application Audience (AUD) tag, not the application ID.
4. Save the policy before deploying the Worker. The custom domain and DNS will be provisioned by Wrangler.

Do not protect `frillab.com/media`, which readers need.

## 5. GitHub

1. Protect `main` with a ruleset that requires a pull request and the checks `validate` and `dependency-review`. The admin waits for exactly these two.
2. Create a fine-grained token for **only** `FrilLab/frillab` with *Contents: read and write* and *Pull requests: read and write*. For check-run reads, grant Checks: read if available; public check runs are readable without authentication. Confirm the organization has approved the token if required, and put its expiry date in your calendar. Prefer a machine account. The token must not be able to bypass the ruleset.

GitHub Actions needs no secrets: it validates, and Cloudflare Workers Builds deploys `main`.

## 6. Settings

| Name | Where | Value |
|---|---|---|
| `GITHUB_TOKEN` | Secret | Token from step 5 |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN` | Secret | `<team>.cloudflareaccess.com`, without `https://` |
| `CLOUDFLARE_ACCESS_AUD` | Secret | Audience tag, 64 characters |
| `database_id` | `admin/wrangler.jsonc` | ID from step 2 |
| `bucket_name` | `admin/wrangler.jsonc` | `frillab-media` |
| `CMS_URL` and `routes` | `admin/wrangler.jsonc` | Admin address. Change both together, and the Access application |
| `SITE_URL`, `GITHUB_REPOSITORY`, `GITHUB_BRANCH` | `admin/wrangler.jsonc` | Already set |
| `AUTOMATION_ENABLED` | `admin/wrangler.jsonc` | `false` until a tool is connected |
| `NEWS_FEED_LIMIT` | Build variable of `frillab`, optional | Articles per feed, default 30 |

[`admin/.env.example`](../admin/.env.example) lists the same names. The bindings `DB`, `MEDIA_BUCKET`, `RATE_LIMITER` and `ASSETS` are configured already.

```sh
# For an existing, already deployed Worker only:
npx wrangler secret put GITHUB_TOKEN --config admin/wrangler.jsonc
npx wrangler secret put CLOUDFLARE_ACCESS_TEAM_DOMAIN --config admin/wrangler.jsonc
npx wrangler secret put CLOUDFLARE_ACCESS_AUD --config admin/wrangler.jsonc
```

For the first deployment, put the three entries in a temporary JSON secrets file outside the repository (see step 8). Do not commit the file or paste tokens into command history. The Worker will reject requests until all three values are valid.

## 7. First administrator

Signing in never creates an account, not even for the first visitor. Register yourself with the address you use in Access:

```sh
npx wrangler d1 execute DB --remote --config admin/wrangler.jsonc --command "INSERT INTO users (id, identity_provider, email, role, created_at, updated_at) VALUES (lower(hex(randomblob(16))), 'access', 'you@example.com', 'admin', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
```

Everyone else is added under *People*, and in the Access policy.

## 8. Deploy

```sh
npm run check
npm run deploy:admin:dry-run
# First deployment only: create this file with an editor; do not commit it.
# On macOS/Linux:
umask 077
mkdir -p "$HOME/.config/frillab"
${EDITOR:-vi} "$HOME/.config/frillab/news-admin-secrets.json"
npm run deploy:admin -- --secrets-file "$HOME/.config/frillab/news-admin-secrets.json"
# After verifying deployment, remove the temporary file.
rm "$HOME/.config/frillab/news-admin-secrets.json"
```

The file contains exactly these JSON fields (replace the placeholders):

```json
{
  "GITHUB_TOKEN": "<fine-grained token>",
  "CLOUDFLARE_ACCESS_TEAM_DOMAIN": "<team>.cloudflareaccess.com",
  "CLOUDFLARE_ACCESS_AUD": "<application audience tag>"
}
```

For later deployments, `npm run deploy:admin` preserves these secrets. Rotate them using the commands in step 6. Check Workers & Pages → frillab-admin → Settings → Domains & Routes: `cms.frillab.com` (custom domain) and `frillab.com/media/*` (route). Check Bindings for DB and MEDIA_BUCKET; do not set up a public R2 domain.

The admin is deployed by hand, separately from the public Worker `frillab`. Apply new migrations before deploying code that needs them.

Then import existing Markdown from the public repository into the CMS. `content/news/ko/nodejs-26-brotli-rce.md` is published; an administrator may import it as Published only when the live site serves the exact revision. `content/news/ko/vite-dev-server-rce.md` is a draft and should be imported as Draft. **The repository is public: draft files checked into Git are visible on GitHub even if the site build hides them.** After confirming the draft is stored in D1/R2, remove its file from main via a PR (this does not erase Git history). Do not put new drafts or private media in the public repository.

## 9. Verify in production

Access and identity
- [ ] `curl -I https://cms.frillab.com/admin/news` redirects to Access; `curl https://cms.frillab.com/admin/api/articles` returns no data.
- [ ] `https://frillab.com/admin/news` returns 404, and `frillab-admin` has no `workers.dev` or preview address.
- [ ] The first administrator can sign in. An address that Access allows but *People* does not list is refused.
- [ ] An author sees only their own articles and no *Publish* button. A deactivated account is refused at once.

Content
- [ ] Saving a draft and uploading an image works. `https://frillab.com/media/<id>` of that image returns 404 in a private window.
- [ ] Publish a small article with every admin page closed. The pull request passes its checks, merges, and the article becomes *Published* within minutes of the deployment.
- [ ] The image returns 200 with `cache-control: public, … immutable`; a second request shows a cache hit.
- [ ] `/news/feed.xml` and `/sitemap.xml` contain the article.
- [ ] Withdraw it. The page returns 404 and it leaves the feed and sitemap.
- [ ] Upload the largest PDF and SVG you expect. If the Worker log shows an exceeded CPU limit, the plan's limit is too low.

Security and operations
- [ ] The bucket has no public access. The token is limited to one repository and has an expiry reminder.
- [ ] MFA is required in Access, Cloudflare and GitHub.
- [ ] `frillab-admin` shows successful scheduled runs under *Triggers*.
- [ ] A backup was made and restored once into a test database.
- [ ] `/`, `/ko`, `/news` and the redirects behave as described in [Deployment](DEPLOYMENT.md). Only `frillab` is connected to `main` in Workers Builds.

## Connecting a tool

Create an Access service token and add a *Service Auth* policy for it to the application. Under *People*, add its client ID with the role *Tool*. Set `AUTOMATION_ENABLED` to `true` and deploy. The tool can add drafts and media, nothing else.

## Usage and cost

The media library shows stored files and bytes. Requests and billing are visible only in Cloudflare: check D1, R2 and `frillab-admin` monthly and set a billing notification. Look up prices at Cloudflare; this repository states none.

The Workers Free plan allows 10 ms of CPU time and 50 D1 queries per request ([Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/limits/), read on 2026-12-28). Whether the CPU time suffices for large uploads and long articles has not been measured. Publishing uses about four queries per article, so keep a batch on that plan to about ten articles.

## Backup and restore

| Data | Backup | Restore |
|---|---|---|
| Published articles | Git | Revert or import |
| D1 | Time Travel is always on: 7 days on the Free plan, 30 on Paid. Beyond that: `npx wrangler d1 export frillab-cms --remote --output backup.sql` | `npx wrangler d1 time-travel restore frillab-cms --timestamp <time>`, or execute the exported file in a new database |
| R2 | `rclone copy` with a temporary read-only token, right after the D1 export | Copy back under the same names |

Exports contain drafts and email addresses: store them encrypted, never in the repository. R2 keeps no old versions. After D1 goes back in time, drafts deleted and autosaves replaced since then may have lost their text; copy those objects from the R2 backup.

Migrations only go forward. Before applying one, note the time; to undo it, deploy the previous code and restore D1 to that time. Changes made since are lost.

## Recovery

| Problem | Action |
|---|---|
| Admin answers 503 | A setting is missing or malformed; its name is in the Worker log |
| “This account has no access” | Add the person under *People*. If their Access identity was recreated, deactivate and activate them once |
| No administrator can sign in | `UPDATE users SET role = 'admin', active = 1, identity_subject = NULL WHERE email = '…'` with the command from step 7 |
| Publishing stays at “Checking” | Open the linked pull request, or cancel. A failed check or a conflict ends the publication by itself |
| “The site did not change within an hour” | Look at the Cloudflare build of `frillab`, fix it, publish again. Images of a page that appeared late are restored by this |
| Saving fails | The text stays in the browser and the previous version on the server. Retry when D1 and R2 are back |
| Token leaked | Revoke it in GitHub, then set a new one. Look at recent pull requests |
| Bad admin release | `npx wrangler rollback --config admin/wrangler.jsonc` |
| Bad public release | Roll back `frillab` in Cloudflare, then revert the commit |
