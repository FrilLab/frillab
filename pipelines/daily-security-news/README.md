# FrilLab Daily Security News Production Pipeline

Standalone TypeScript consumer project for producing daily Korean developer security short-form videos (30–60s, 1080×1920 vertical) for the FrilLab YouTube channel.

All news-specific ingestion, editorial selection, fact verification, and publishing logic lives here — **outside** the `FrilRemotion` reusable core and **outside** the static `frillab.com` website bundle.

## Architecture Overview

- **Collector & State Layer (Cloudflare Workers + Cron Triggers + D1, or local Node + `node:sqlite`)**:
  - Polls official APIs and RSS/JSON feeds only (no scraping): GitHub Security Advisories, NVD CVE 2.0, OSV, Node.js Vulnerability RSS, Spring Security RSS, Kubernetes Official CVE Feed, and CISA KEV.
  - Incremental per-source cursors, pagination, rate-limit backoff (`Retry-After` / `x-ratelimit-reset`), CVE/GHSA/OSV alias normalization, source conflict detection, update/withdrawal tracking, and idempotent processing.
- **Deterministic Editorial Selector**:
  - Scores advisories across 6 developer categories (`nodejs_npm`, `react_nextjs_js_ts`, `java_spring`, `docker_cloud`, `github_supply_chain`, `postgres_redis_devtools`) before any AI call.
  - Selects 1–3 high-relevance topics/day and **skips publication** when no advisory meets the relevance threshold.
- **Source-Grounded Editorial & AI Budget Layer**:
  - Treats all retrieved advisory content as untrusted data (strips HTML/scripts and neutralizes prompt-injection patterns).
  - Enforces validated JSON schema (`schemas/editorial-record.v1.schema.json`), claim-level source quotes, official URL allowlisting, anti-sensationalism checks, and anti-verbatim checks.
  - Free-tier only (`manual-json` fallback default, optional `gemini-free` or `cloudflare-workers-ai`), response caching, hard daily request/token caps, and **no silent paid fallback**.
- **Video Production Layer (FrilRemotion Consumer)**:
  - Transforms approved editorial records into the news-agnostic `frilremotion.project/v1` contract (`schemas/frilremotion-project.v1.schema.json`).
  - Uses FrilRemotion's `FadeIn` primitive (copied via FrilAdd v1 target `src/video/components/fade-in/` with MIT license).
  - Resolves reviewed CC0 assets from FrilAssets (`registry/public/assets.json`), generates clean geometric SVG fallbacks when assets are missing or still `draft`, and records follow-up items in `frilassets-followup.json`.
  - Accepts prepared audio (`--audio`), external TTS (`--external-tts`), or zero-cost local macOS Korean TTS (`--local-tts`), and renders 1080×1920 MP4 + thumbnails + synchronized `.srt`/`.vtt` captions.
- **Publication & Correction Workflow**:
  - State machine: `collected → selected → drafted → verified → approved → rendered → ready_for_upload → published` (+ `rejected`, `needs_revision`, `needs_review`, `deferred_budget`, `correction_required`).
  - Manual upload bundle (`upload-bundle/youtube-metadata.json` + `UPLOAD_CHECKLIST.md`) is the default path.
  - Optional YouTube Data API v3 upload is disabled for automatic public publishing by default and enforces owner approval + duplicate video ID prevention.

## Quickstart (Local)

```sh
cd pipelines/daily-security-news
npm ci
cp .env.example .env
npm run typecheck
npm test
```

## Runnable Workflow Commands

```sh
# 1. Incremental collection from official APIs/RSS + advisory correction watch
npm run cli -- collect

# 2. Deterministic selection (1-3 topics/day, skips when nothing qualifies)
npm run cli -- select --max 3

# 3. Export manual AI prompt pack (or call configured free-tier AI within daily budget)
npm run cli -- draft --episode <episodeId>

# 4. Import manually generated/edited editorial JSON (validated against schema)
npm run cli -- import-draft --episode <episodeId> --file <draft.json>

# 5. Cross-check every claim, CVE/GHSA ID, version string, and source URL
npm run cli -- verify --episode <episodeId>

# 6. Owner review & approval gate
npm run cli -- approve --episode <episodeId> --by owner
# (or reject / request revision without creating duplicates)
npm run cli -- revise --episode <episodeId> --note "Fix version range wording"
npm run cli -- reject --episode <episodeId> --reason "Not actionable for developers"

# 7. Transform approved record into FrilRemotionProjectV1 JSON + captions + audio
npm run cli -- build-project --episode <episodeId> --audio /path/to/narration.wav
# (or --external-tts /path/to/tts.mp3, or --local-tts on macOS)

# 8. Render 1080x1920 MP4 + vertical & 16:9 thumbnails via Remotion
npm run cli -- render --episode <episodeId>

# 9. Generate manual YouTube upload bundle (title, description, sources, tags, checklist)
npm run cli -- package --episode <episodeId>

# 10. Record actual uploaded YouTube video ID after manual upload (prevents duplicates)
npm run cli -- mark-published --episode <episodeId> --video-id <YOUTUBE_VIDEO_ID>

# Inspect cursors, episodes, and open advisory corrections
npm run cli -- status
npm run cli -- check-corrections
```

## Documentation

- [Architecture & Ecosystem Boundaries](docs/ARCHITECTURE.md)
- [Daily Operations, Scheduling & Failure Recovery](docs/OPERATIONS.md)
- [Resource Usage, Free-Tier Cost & Compliance Report](docs/COST_AND_COMPLIANCE.md)
