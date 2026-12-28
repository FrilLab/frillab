# Website security operations

## Automated controls

- Validate website: pull requests, main and manual dispatch; SHA-pinned actions, no persisted checkout credentials, contents read only, npm ci, npm audit (high/critical), lint, types, build, tests, a browser test of the News admin and Wrangler dry runs for both Workers.
- Dependency review: reject newly introduced high/critical dependency vulnerabilities in PRs; dependency graph must be enabled.
- CodeQL: JavaScript/TypeScript and GitHub Actions on main, weekly and manually. This matches the organization convention; it is not a required PR check because it does not run on PRs. Do not configure duplicate default CodeQL setup alongside this advanced workflow.
- Scheduled security audit: weekly npm audit of the lockfile including dev/build dependencies; no dependency install required.
- Dependabot: grouped weekly routine patches and Action updates, maximum two open version-update PRs per ecosystem. Security updates are governed by repository settings separately. Review all changes, including SHA pins, before merging.
- Browser: strict CSP, HSTS for this host only, anti-framing, restricted permissions, MIME-sniff prevention, fixed redirects. News is served by a separate Worker that sends the same headers; its admin is behind Cloudflare Access; see its [security measures](NEWS.md#security).
- npm: exact direct versions, lockfile integrity and explicit version-specific native install-script allowlist. Inspect any changed install script and its package provenance before approving an update. Do not bypass installer policy.

## Administrator checklist (manual)

Repository Settings → Advanced Security / Code security and analysis:
- Enable Dependency graph, Dependabot alerts and Dependabot security updates.
- Enable Secret scanning and Push protection; verify inherited organization settings and bypass permissions.
- Enable private vulnerability reporting.
- Verify CodeQL results under Security → Code scanning after the workflow runs on main.

Settings → Rules → Rulesets:
- Target main; require a pull request and successful Validate website / validate and Dependency review / dependency-review checks after their first successful runs.
- Block force pushes and deletion; require conversation resolution.
- Require review when another maintainer is available. Do not enforce an impossible independent approval for a single-maintainer repo; narrowly scope documented emergency bypass.
- CODEOWNERS identifies the maintainer but does not independently enforce review.

Settings → Actions → General:
- Read-only default workflow token permissions; disallow Actions creating/approving PRs unless justified.
- Require full-length action commit SHAs and allowed trusted actions at organization level.
- Require approval for workflows from all outside collaborators if supported.
- No deployment secrets in this repository; production deploy uses scoped Cloudflare Git integration.

Cloudflare:
- Connect only this repo, protect main, keep preview deployments disabled initially.
- Use HTTPS and verify the apex domain and TLS configuration; review any existing DNS records before changes.
- Use MFA for operator accounts. Keep the public Worker's runtime variables empty; admin secrets belong only to `frillab-admin`, and never use frontend build variables for secrets.
- Verify live headers and redirects after deploy; do not apply HSTS preload or includeSubDomains without auditing all sibling domains.
- Keep Cloudflare deployment history available for rollback.

The checklist is not a claim that administrator settings are already enabled. Verify in the dashboard, including old logs and all branches for secrets. Follow the organization incident runbook for reporting, containment, rotation and recovery.
