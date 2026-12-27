# Security policy

## Supported versions

The current production deployment and the default branch are supported. Historical deployments are not maintained.

## Private reporting

Use [Report a vulnerability](https://github.com/FrilLab/frillab/security/advisories/new) if private reporting is enabled. Otherwise follow the [organization security policy](https://github.com/FrilLab/.github/blob/main/SECURITY.md). Include affected revision or URL, impact, sanitized evidence, and safe reproduction steps. Do not disclose vulnerabilities, credentials or personal information in public issues or PRs.

Maintainers triage reports and coordinate remediation and disclosure. See the [organization security runbook](https://github.com/FrilLab/Engineering-Standard/blob/main/operations/security.md) and [website security operations](docs/SECURITY.md).

## Security boundary

The public website intentionally has no application backend, login, database, runtime secrets or analytics SDK. The separate News admin (`/admin`, `/media`) has all but the last; its measures are described in [News operations](docs/NEWS.md#security). Hosting providers may process request metadata. Never publish secrets through source, build environment variables, logs, or static assets.
