# Daily Operations, Scheduling & Failure Recovery Runbook

## 1. Configurable KST Schedule (`config/schedule.json`)

Default target cadence (Asia/Seoul, UTC+9):

| Window | KST | UTC Cron | Purpose |
|---|---|---|---|
| Morning Collection | `07:00 KST` | `0 22 * * *` | Incremental collection, alias normalization, correction check, deterministic selection (1–3 topics or 0 if none qualify) |
| Owner Review | `08:00–09:00 KST` | Manual | Inspect selected topics, verify claims against official URLs, approve or revise |
| Target Publish | `09:30–12:00 KST` | Manual | Build project, render MP4/thumbnails, manually upload to YouTube Studio, record Video ID |
| Evening Update Watch | `19:00 KST` | `0 10 * * *` | Check advisory amendments/withdrawals and urgent high-severity releases |

> **Authorization Guard**: Live Cloudflare Cron Triggers are intentionally **not activated** in `wrangler.jsonc`. Do not deploy or enable Cron Triggers until the owner explicitly authorizes provisioning the D1 database and Worker.

### Enabling Cloudflare Workers + D1 (When Authorized)

```sh
cd pipelines/daily-security-news
npx wrangler d1 create frillab-security-news
# Copy the returned database_id into wrangler.jsonc
npx wrangler d1 migrations apply frillab-security-news --remote
# Uncomment "triggers": { "crons": ["0 22 * * *", "0 10 * * *"] } in wrangler.jsonc
# Optionally set free-tier secrets (never paid keys without authorization):
# npx wrangler secret put GITHUB_TOKEN
# npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy --dry-run
npx wrangler deploy
```

## 2. Daily Owner Workflow (No Manual Timeline Editing)

1. Run `npm run cli -- status` (or `npm run cli -- collect && npm run cli -- select --max 3`).
2. If `skippedBecauseNoRelevantTopics: true`, stop for the day — do not force publication.
3. For each selected episode:
   - Run `npm run cli -- draft --episode <episodeId>` (creates `episodes/<episodeId>/ai-prompt-pack.json`, or runs free-tier AI if configured).
   - If using `manual-json`, paste the prompt pack into your preferred AI tool, save the JSON response, and run `npm run cli -- import-draft --episode <episodeId> --file <draft.json>`.
   - Run `npm run cli -- verify --episode <episodeId>` and inspect `verification-report.json`.
   - Confirm facts against the cited official URLs and run `npm run cli -- approve --episode <episodeId> --by owner`.
   - Build project & attach audio:
     - With prepared voiceover/external TTS: `npm run cli -- build-project --episode <episodeId> --audio /path/to/voice.wav`
     - Or local zero-cost macOS Korean TTS: `npm run cli -- build-project --episode <episodeId> --local-tts`
   - Render finished MP4 + thumbnails: `npm run cli -- render --episode <episodeId>`
   - Generate upload metadata & checklist: `npm run cli -- package --episode <episodeId>`
4. Review `episodes/<episodeId>/rendered/video.mp4` and follow `episodes/<episodeId>/upload-bundle/UPLOAD_CHECKLIST.md` to upload via YouTube Studio.
5. Record the uploaded ID so duplicates are blocked permanently:
   `npm run cli -- mark-published --episode <episodeId> --video-id <YOUTUBE_VIDEO_ID>`

## 3. Advisory Update & Withdrawal Correction Workflow

Every `collect` run (or `npm run cli -- check-corrections`) compares each active/published episode's `advisory_hash_at_draft` against the latest canonical advisory hash and status:

- **If source advisory is updated or withdrawn**:
  1. Episode transitions to `correction_required`.
  2. A Korean correction draft is recorded in `correction_notices`.
  3. **Before upload**: run `revise` → update editorial JSON → `verify` → `approve` → `build-project` → `render` → `package`.
  4. **After upload**: post a pinned correction comment, update the YouTube description with the updated official link/version, or unlist/privatize if the CVE was withdrawn.

## 4. Failure Recovery Procedures

| Failure Mode | System Behavior | Recovery Action |
|---|---|---|
| Single API/RSS down or `429` rate limit | Retries with exponential backoff + `Retry-After`; failed source logs error in `source_cursors` without breaking other sources or advancing its cursor | Re-run `npm run cli -- collect --sources <sourceId>` later; cursor resumes cleanly |
| AI free-tier daily budget exhausted or HTTP `429` | Hard stop (`deferred_budget`); **never switches to a paid provider** | Wait for KST daily reset OR use `episodes/<id>/ai-prompt-pack.json` + `import-draft` |
| Source disagreement (`conflictFlag=true`) | Verifier sets `needs_review` with conflict details | Check vendor advisory directly; edit draft if needed; `approve --note "..."` |
| Remotion render fails | Episode stays `approved` (no corrupt publish state); `public/render-assets/` cleaned on retry | Check Chrome path (`--chrome`), inspect `remotion-input-props.json`, re-run `render` |
| Duplicate run triggered twice | Idempotent DB unique constraints prevent duplicate advisories, episodes, or YouTube video IDs | Safe to re-run `collect` and `select` at any time |
