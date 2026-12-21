# Resource, Operating Cost & Compliance Report

*Verified as of December 2026 against official provider documentation.*

## 1. Monthly Operating Cost Estimate (Free-Tier Baseline)

| Component | Service / Tier | Verified Free-Tier Limits | Expected Daily Usage (1–3 topics/day) | Est. Monthly Cost |
|---|---|---|---|---|
| Collector & Scheduler | Cloudflare Workers + Cron Triggers (Free) | 100,000 req/day, 10 ms CPU/invocation, 50 subrequests/invocation, up to 3 Cron Triggers | 2 Cron invocations/day, ~14 subrequests/run (`maxPagesPerRun=2`) | **$0** |
| Persistent State | Cloudflare D1 (Free) | 5M row reads/day, 100k row writes/day, 500 MB storage | <5,000 reads/day, <500 writes/day, <10 MB/year | **$0** |
| Local Fallback DB | Node built-in `node:sqlite` | Local file (~1–5 MB) | Same SQL schema as D1 | **$0** |
| Editorial AI (Option A — Default) | `manual-json` fallback | Unlimited local validation | 1–3 JSON imports/day | **$0** |
| Editorial AI (Option B — Optional) | Google Gemini API Free Tier (`gemini-2.5-flash`) | Per-project free RPM/TPM/RPD caps; no billing account needed | Capped at `<= 10 req/day`, cached in `ai_cache` | **$0** |
| Editorial AI (Option C — Optional) | Cloudflare Workers AI Free Tier | 10,000 Neurons/day (resets 00:00 UTC) | Hard cap set to 8,000 Neurons/day | **$0** |
| Video Rendering | Local Remotion + Chrome + `ffmpeg` | Free Remotion license for individuals & for-profit teams up to 3 people | 1–3 renders/day (~15–30s local CPU per 45s MP4) | **$0** |
| Narration Audio | Prepared human audio / external TTS / macOS local `say` | Local zero-cost or owner-supplied audio | 1–3 tracks/day | **$0** |
| **Total Baseline** | | | | **$0 / month** |

> **No Paid Infrastructure Provisioned**: No cloud VM, no Docker stack, no paid render server, and no local LLM server are required.

## 2. Commercial-Use & Licensing Verification

1. **Remotion License** (`https://www.remotion.dev/license`):
   - **Free for unlimited commercial use** for individuals and small for-profit companies with **up to 3 people** (and non-profits of any size).
   - **Action threshold**: If FrilLab grows to **4+ employees/team members**, a paid Remotion Company License is required (Creators: $25/seat/mo; Automators: $0.01/render with $100/mo minimum).
2. **FrilRemotion (`FadeIn` primitive)**:
   - MIT-licensed (`src/video/components/fade-in/LICENSE` retained alongside copied primitive).
3. **FrilAssets Media Rights**:
   - Only assets marked `status: "published"` and `assetLicense: "CC0-1.0"` in `registry/public/assets.json` are auto-consumed.
   - As of 2026-12-21, FrilAssets' `security-tech-media` collection (12 items) is in `status: "draft"` with `rightsReview: false`. Until maintainer CC0 sign-off is complete, this pipeline uses 100% original geometric SVG fallbacks and records follow-up items in `frilassets-followup.json`.
4. **Google Gemini API Free Tier Commercial Terms**:
   - Commercial use of free-tier outputs is permitted under Google's terms.
   - **Privacy constraint**: Free-tier inputs/outputs may be used by Google to improve models. Therefore, **only public security advisories (never private code, credentials, or PII)** may be sent when `AI_PROVIDER=gemini-free`.
5. **Cloudflare Workers / D1 Free Tier Enforcement**:
   - Strict daily limits; exceeding D1 reads/writes or Workers AI neurons fails requests cleanly until 00:00 UTC. Keep `COLLECTOR_MAX_PAGES_PER_SOURCE=2` so each Cron invocation stays well under the 50 subrequest ceiling.
6. **YouTube Monetization, Copyright & AI Disclosure**:
   - Every video adds original Korean educational explanation, developer impact analysis, and concrete verification checklists — never raw advisory read-alouds or copied third-party media.
   - Official vendor/CVE source URLs are cited in both the video outro and YouTube description.
   - `aiDisclosure` explicitly tracks `assistedScript`, `syntheticVoice`, and `containsAlteredRealisticMedia` (`false` for abstract geometric security graphics + developer slides, while transparently disclosing AI-assisted drafting and TTS narration in the description and footer).
   - **No monetization or revenue claims are made**: monetization depends on YouTube Partner Program eligibility and ongoing manual editorial quality.
