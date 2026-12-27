# Roadmap

Intended direction only. Nothing here is implemented, and each item needs its own reviewed pull request.

## Editorial content

FrilLab will publish technical articles, security news, and video showcase pages in English and Korean where translations exist.

- **Source:** Markdown files in this repository, reviewed through pull requests. No CMS or database.
- **Delivery:** the existing static prerendering (`scripts/prerender.tsx`) and Workers Static Assets. No runtime Worker.
- **Video pages:** transcript or narration script, official source references, links to related FrilLab projects and resources, and downloadable captions where redistribution is permitted.
- **Discoverability:** meaningful HTML, stable URLs, canonical and social metadata, sitemap entries, RSS, and relevant structured data.
- **Media:** small reviewed files may live in the repository. Consider Cloudflare R2 only when media size justifies it; embedding or serving external media also requires a Content-Security-Policy review.

The first candidate article is the preserved draft [CVE-2026-140097 (Vite)](editorial/2026-12-21-cve-2026-140097.md).

## Editorial rules for security news

These decisions carry over from the removed pipeline and apply to manual writing too:

- Cite official sources: vendor advisories first, then GitHub Security Advisories, OSV, NVD, and CISA KEV.
- Tie every version, identifier, severity, and exploitation claim to a cited source. State what is unconfirmed.
- Treat advisory text as untrusted input, especially when an AI tool reads it.
- Require human approval before publishing, and disclose AI-assisted scripts and synthetic narration.
- Correct published content when an advisory is updated or withdrawn. Publish only when an advisory is relevant to readers.

## Automation

An earlier daily security news CLI and Worker (pull requests #28 and #33) was removed because it came before the projects it depended on were stable. Its implementation remains in Git history. Any future automation must meet the [development policy](ECOSYSTEM.md#independent-first-development-policy) and must not live in this repository.
