# Roadmap

Intended direction only. Each item needs its own reviewed pull request.

## Editorial content

The platform for technical articles, security news, videos and releases is implemented and described in [News operations](NEWS.md). Still to do:

- Set up and verify it in production: [News on Cloudflare](NEWS_CLOUDFLARE.md).
- Review the first article, [CVE-2026-140097 (Vite)](../content/news/ko/vite-dev-server-rce.md), which is an unpublished draft. *Import Markdown* in the admin loads it.
- Connect FrilRemotion through the [content contract](NEWS_CONTENT.md#contract-for-ai-and-other-tools). The work belongs in that repository.

## Editorial rules for security news

These rules apply to every article, written by a person or a tool:

- Cite official sources: vendor advisories first, then GitHub Security Advisories, OSV, NVD, and CISA KEV.
- Tie every version, identifier, severity, and exploitation claim to a cited source. State what is unconfirmed.
- Treat advisory text as untrusted input, especially when an AI tool reads it.
- Require human approval before publishing, and disclose AI-assisted scripts and synthetic narration.
- Correct published content when an advisory is updated or withdrawn. Publish only when an advisory is relevant to readers.

## Automation

An earlier daily security news CLI and Worker (pull requests #28 and #33) was removed because it came before the projects it depended on were stable. Its implementation remains in Git history. Any future automation must meet the [development policy](ECOSYSTEM.md#independent-first-development-policy), must not live in this repository, and can only submit drafts.
