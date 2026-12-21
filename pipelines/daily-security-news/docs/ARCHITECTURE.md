# Architecture & Ecosystem Boundaries

## 1. Repository & Ownership Separation

- **`FrilLab/frillab`**: Public static organization homepage (`frillab.com`). Zero runtime Workers, zero D1 databases, zero news automation code inside `src/` or `dist/`.
- **`FrilLab/frilremotion`**: Independent reusable motion/video primitive library (`FadeIn`, future reusable compositions). **Zero channel or security-news business logic belongs in FrilRemotion.** This pipeline consumes FrilRemotion strictly through:
  1. The news-agnostic project contract (`schemas/frilremotion-project.v1.schema.json`).
  2. FrilAdd-style copied primitives (`src/video/components/fade-in/FadeIn.tsx` + MIT `LICENSE`).
- **`FrilLab/frilassets`**: Reviewed CC0 media asset catalog. This pipeline only auto-binds assets with `status === "published"` and `assetLicense === "CC0-1.0"` from `registry/public/assets.json`. Missing or `draft` assets (such as the current 12 `security-tech-media` draft items pending rights review) trigger deterministic original SVG fallbacks and are logged to `frilassets-followup.json`.
- **`pipelines/daily-security-news/`** (this standalone consumer project): Can be extracted cleanly to a dedicated repository (e.g., `FrilLab/frillab-security-news`) once approved by the owner.

## 2. Hybrid Execution Architecture (Zero Paid Servers)

```text
[Official APIs & RSS Feeds]
  GHSA · NVD 2.0 · OSV · Node.js RSS · Spring RSS · K8s CVE JSON · CISA KEV
            │
            ▼ (Cloudflare Cron Trigger 2x/day OR local `npm run cli -- collect`)
[Collector + Alias Normalizer + Deterministic Selector]
            │
            ▼ (Unified DbAdapter: Cloudflare D1 in cloud / node:sqlite locally)
[Persistent State: cursors, raw/canonical advisories, aliases, episodes, ai_cache, ai_budget]
            │
            ▼ (Free-tier AI within daily cap OR manual-json prompt pack)
[Source Verifier + Owner Approval Gate]
            │
            ▼ (Local macOS / CI consumer runner — no paid render server)
[FrilRemotionProjectV1 Builder + Remotion Render -> MP4 + Thumbnails + SRT/VTT + Upload Bundle]
            │
            ▼ (Manual YouTube Studio upload default; optional private-first API disabled by default)
[YouTube Video ID Tracking + Advisory Update/Withdrawal Correction Watcher]
```

## 3. Idempotency & Duplicate Prevention

1. **Raw advisory level**: `UNIQUE(source_id, external_id)` + SHA-256 `content_hash`.
2. **Canonical advisory level**: `advisory_aliases` table maps every CVE, GHSA, and OSV ID to one canonical ID (preferring `CVE` > `GHSA` > `OSV`).
3. **Episode level**: `episodes.canonical_id` has a `UNIQUE` constraint — repeated collection or selection runs can never create two episodes for the same vulnerability.
4. **Publication level**: `episodes.youtube_video_id` has a `UNIQUE` constraint and upload guards reject any episode that already has a recorded video ID.
5. **AI call level**: `ai_cache` stores results keyed by `sha256(provider + model + promptVersion + sourceBundle)`.
