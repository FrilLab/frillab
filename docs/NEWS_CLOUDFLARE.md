# News on Cloudflare

Steps for an operator. Reuse existing resources if their configuration matches this guide; do not create duplicates. The homepage has its own guide: [Deployment](DEPLOYMENT.md).

**The CMS already runs with GitHub publishing?** Go to [Moving from GitHub publishing](#moving-from-github-publishing). Steps 1–6 are for a new account.

You need: a Cloudflare role that may edit Workers, D1, R2, DNS and Zero Trust for the account with `frillab.com`; a local checkout with `npm ci` done and `npx wrangler login`.

Follow the order. Access comes before the first deployment, so the admin is never reachable without it. Use Node 24 and the repository lockfile. Confirm the logged-in Cloudflare account before creating any resources:

```sh
npm ci
npx wrangler login
npx wrangler whoami
```

## 1. D1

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

## 2. R2

```sh
npx wrangler r2 bucket list
# Only if frillab-media does not already exist:
npx wrangler r2 bucket create frillab-media
npx wrangler r2 bucket dev-url get frillab-media     # must be disabled
npx wrangler r2 bucket domain list frillab-media     # must be empty
```

The bucket holds drafts, so it gets **no public domain and no `r2.dev` URL**. The Worker serves `/media/<id>` and returns a file only after its article was published. It reaches the bucket through a binding, so there are no R2 API keys and no CORS policy. Do not add lifecycle rules that delete objects.

## 3. Cloudflare Access

1. In Zero Trust → Access controls → Applications, create a self-hosted application (Add public hostname). Select `cms` under `frillab.com`; leave the path empty to protect the whole host.
2. Create an Allow policy with Include → Emails → your exact administrator email address. Do not use Everyone or Bypass. Choose a session of at most 24 hours. Configure an identity provider and enforce MFA using its supported method or Access independent MFA; an email one-time PIN alone is not MFA.
3. In Zero Trust Settings, note the team domain (`<team>.cloudflareaccess.com`, without the scheme). In the application details/configuration, copy its Application Audience (AUD) tag, not the application ID.
4. Save the policy before deploying the Worker. The custom domain and DNS will be provisioned by Wrangler.

Access covers `cms.frillab.com` only. Never add `frillab.com`, `/news`, `/media` or `/sitemap.xml` to it: readers need them.

## 4. Settings

| Name | Where | Value |
|---|---|---|
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN` | Secret | `<team>.cloudflareaccess.com`, without `https://` |
| `CLOUDFLARE_ACCESS_AUD` | Secret | Audience tag, 64 characters |
| `database_id` | `admin/wrangler.jsonc` | ID from step 1 |
| `bucket_name` | `admin/wrangler.jsonc` | `frillab-media` |
| `CMS_URL` and `routes` | `admin/wrangler.jsonc` | Admin address. Change both together, and the Access application |
| `SITE_URL` | `admin/wrangler.jsonc` | Already set |
| `AUTOMATION_ENABLED` | `admin/wrangler.jsonc` | `false` until a tool is connected |

[`admin/.env.example`](../admin/.env.example) lists the same names. The bindings `DB`, `MEDIA_BUCKET`, `RATE_LIMITER` and `ASSETS` are configured already.

```sh
# For an existing, already deployed Worker only:
npx wrangler secret put CLOUDFLARE_ACCESS_TEAM_DOMAIN --config admin/wrangler.jsonc
npx wrangler secret put CLOUDFLARE_ACCESS_AUD --config admin/wrangler.jsonc
```

For the first deployment, put the two entries in a temporary JSON secrets file outside the repository (see step 6). Do not commit the file or paste tokens into command history. The Worker will reject requests until both values are valid.

## 5. First administrator

Signing in never creates an account, not even for the first visitor. Register yourself with the address you use in Access:

```sh
npx wrangler d1 execute DB --remote --config admin/wrangler.jsonc --command "INSERT INTO users (id, identity_provider, email, role, created_at, updated_at) VALUES (lower(hex(randomblob(16))), 'access', 'you@example.com', 'admin', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
```

Everyone else is added under *People*, and in the Access policy.

## 6. Deploy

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
  "CLOUDFLARE_ACCESS_TEAM_DOMAIN": "<team>.cloudflareaccess.com",
  "CLOUDFLARE_ACCESS_AUD": "<application audience tag>"
}
```

For later deployments, `npm run deploy:admin` preserves these secrets. Rotate them using the commands in step 4. Check Workers & Pages → frillab-admin → Settings → Domains & Routes: `cms.frillab.com` (custom domain) and the routes `frillab.com/news*`, `/ko/news*`, `/ja/news*`, `/sitemap*` and `/media/*`. They go before the static site. The first pattern matches every address that starts with `/news`, so a future static page such as `/newsletter` would need a change here. Check Bindings for DB and MEDIA_BUCKET; do not set up a public R2 domain.

The Worker is deployed by hand, separately from the static site `frillab`, and only when its code changes. Apply new migrations before deploying code that needs them. Each deployment starts with an empty cache.

## 7. Verify in production

Access and identity
- [ ] `curl -I https://cms.frillab.com/admin/news` redirects to Access; `curl https://cms.frillab.com/admin/api/articles` returns no data.
- [ ] `https://frillab.com/admin/news` returns 404, and `frillab-admin` has no `workers.dev` or preview address.
- [ ] The first administrator can sign in. An address that Access allows but *People* does not list is refused.
- [ ] An author sees only their own articles and no *Publish* button. A deactivated account is refused at once.

Content
- [ ] Saving a draft and uploading an image works. `https://frillab.com/media/<id>` of that image returns 404 in a private window.
- [ ] Open `/news`, publish a small article, and reload: it is there. Edit it and publish again: the page shows the change. The admin shows no note about old copies.
- [ ] The repository has no new pull request, commit or Actions run, and neither Worker a new deployment.
- [ ] `curl -sI https://frillab.com/news` twice: the second answer has `cf-cache-status: HIT`. `curl -sI https://cms.frillab.com/admin/api/articles` never has.
- [ ] The image returns 200 with `cache-control: public, … immutable`; a second request shows a cache hit.
- [ ] `/news/feed.xml` and `/sitemap.xml` contain the article.
- [ ] Withdraw it. The page and its image return 404 at once, also from another network, and it leaves the lists, feed and sitemap.
- [ ] Upload the largest PDF and SVG you expect. If the Worker log shows an exceeded CPU limit, the plan's limit is too low.

Security and operations
- [ ] The bucket has no public access.
- [ ] MFA is required in Access, Cloudflare and GitHub.
- [ ] `frillab-admin` shows successful scheduled runs under *Triggers*.
- [ ] A backup was made and restored once into a test database.
- [ ] `/`, `/ko`, `/news` and the redirects behave as described in [Deployment](DEPLOYMENT.md). Only `frillab` is connected to `main` in Workers Builds.

## Moving from GitHub publishing

For the CMS that already runs with `GITHUB_TOKEN`. D1 `frillab-cms`, R2 `frillab-media`, the Access application, both Workers, all people, drafts, revisions and logs stay. News stays online throughout, because the static pages are removed last. **Do not merge the pull request before step 5.**

| | Change |
|---|---|
| Worker routes | Five new ones on `frillab-admin`, set by the deployment |
| D1 and R2 bindings | None |
| D1 migration | `0003_direct_publishing.sql`: two new tables, nothing removed. A publication still waiting for GitHub ends, and its article returns to its previous state |
| Secrets | `GITHUB_TOKEN` is no longer read. Delete it in step 6 |
| Cron | Every five minutes → hourly, set by the deployment |
| Access, DNS | None |

1. Finish or cancel a running publication. Check out the branch of the pull request and sign in:

   ```sh
   npm ci
   npx wrangler whoami
   date -u +%Y-%m-%dT%H:%M:%SZ     # write it down: Time Travel can return D1 to this moment
   npm run check
   ```
2. Create the tables. The running admin does not notice.

   ```sh
   npm run migrate:admin
   ```
3. Import the articles in `content/news`, and prepare the public pages of articles that are already published in the CMS. The first command only shows what would happen. With several administrators, add `--as <email>`.

   ```sh
   npm run import:news -- --remote
   npm run import:news -- --remote --apply
   ```

   `conflict` means the CMS has another version or another article at that address; it stays untouched, and a person decides. `failed` names the reason. Continue only if no line says “Do not deploy”. The command never overwrites and never adds twice, so after an interruption run it again.
4. Deploy. From here `/news` comes from D1 and R2.

   ```sh
   npm run deploy:admin
   npm run import:news -- --remote --verify
   ```

   The last line must say that published articles are there and drafts are not. Then go through [Verify](#7-verify-in-production).

   To go back: Workers & Pages → frillab-admin → Settings → Domains & Routes → delete the three `news*` routes and `sitemap*`. The static pages answer again.
5. Merge the pull request. Workers Builds deploys the homepage without News; `/news` keeps working through the routes.
6. When everything works, remove the token:

   ```sh
   npx wrangler secret delete GITHUB_TOKEN --config admin/wrangler.jsonc
   ```

   Then revoke it on GitHub: Settings → Developer settings → Personal access tokens → Fine-grained tokens → the token for `FrilLab/frillab` → Delete. Nothing else may use it.
7. In a separate pull request, delete `content/news`. The drafts in it are public on GitHub. This does not remove them from the Git history; treat them as published.

## Connecting a tool

Create an Access service token and add a *Service Auth* policy for it to the application. Under *People*, add its client ID with the role *Tool*. Set `AUTOMATION_ENABLED` to `true` and deploy. The tool can add drafts and media, nothing else.

## Usage and cost

The media library shows stored files and bytes. Requests and billing are visible only in Cloudflare: check D1, R2 and `frillab-admin` monthly and set a billing notification. Look up prices at Cloudflare; this repository states none.

A page from the cache is one billed request without CPU time; otherwise it is two, one for each entrypoint. Static pages of the homepage are not affected.

The Workers Free plan allows 10 ms of CPU time and 1,000 D1 queries per request, where a batch counts as one ([Workers](https://developers.cloudflare.com/workers/platform/limits/), [D1](https://developers.cloudflare.com/d1/platform/limits/), read on 2026-12-28). **Whether 10 ms suffice has not been measured in production.** Checking and rendering a short article took 0.8 ms on a Mac, but about 9 ms the first time in a new process. Look at CPU time under Workers & Pages → frillab-admin → Observability after the first day. If requests exceed the limit (error 1102), publish fewer articles at once or use the Paid plan.

## Backup and restore

| Data | Backup | Restore |
|---|---|---|
| D1 | Time Travel is always on: 7 days on the Free plan, 30 on Paid. Beyond that: `npx wrangler d1 export frillab-cms --remote --output backup.sql` | `npx wrangler d1 time-travel restore frillab-cms --timestamp <time>`, or execute the exported file in a new database |
| R2 | `rclone copy` with a temporary read-only token, right after the D1 export | Copy back under the same names |

Exports contain drafts and email addresses: store them encrypted, never in the repository. R2 keeps no old versions. After D1 goes back in time, drafts deleted and autosaves replaced since then may have lost their text; copy those objects from the R2 backup.

Migrations only go forward. Before applying one, note the time; to undo it, deploy the previous code and restore D1 to that time. Changes made since are lost.

## Recovery

| Problem | Action |
|---|---|
| Admin answers 503 | A setting is missing or malformed; its name is in the Worker log |
| “This account has no access” | Add the person under *People*. If their Access identity was recreated, deactivate and activate them once |
| No administrator can sign in | `UPDATE users SET role = 'admin', active = 1, identity_subject = NULL WHERE email = '…'` with the command from step 5 |
| Publishing fails | Nothing changed. Try again; the incident number leads to the Worker log |
| Readers still see an old version | Wait five minutes. If it stays, `npm run deploy:admin` starts with an empty cache |
| News answers 503 | D1, R2 or a setting. The reason is in the Worker log under the incident number |
| Saving fails | The text stays in the browser and the previous version on the server. Retry when D1 and R2 are back |
| Bad release of admin or News | `npx wrangler rollback --config admin/wrangler.jsonc` |
| Bad release of the homepage | Roll back `frillab` in Cloudflare, then revert the commit |
