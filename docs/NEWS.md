# News operations

Write, review and publish at `/admin/news`; readers get static pages at `/news`, `/ko/news` and `/ja/news`. The format is described in [News content format](NEWS_CONTENT.md), the production setup in [News on Cloudflare](NEWS_CLOUDFLARE.md).

> The production setup has not been done yet. Everything below works locally today.

## How it fits together

```
Editor ─► admin Worker ─► R2 (drafts, history, media)
                │ approve, publish
                ▼
      pull request with Markdown ─► required checks ─► merge ─► static build ─► /news
```

The public site has no server code and never reads R2 for text. Drafts exist only in private storage. If the admin Worker is down, published pages stay up; only their images depend on it.

| Folder | Content |
|---|---|
| `news/` | Schema, Markdown, validation, lifecycle and media rules shared by everything else |
| `src/news/`, `scripts/build-news.tsx` | Public pages and their build |
| `admin/app/`, `admin/server/` | Editor, and the API with its storage and publishing adapters |
| `content/` | Published articles, media manifests, JSON Schemas |

## Local use

```sh
npm run admin      # http://localhost:8788/admin/news, prints the access key
```

Data stays in `.local/`, which Git ignores. “Publish” builds the real site and serves it from the same address, so the whole flow can be tried without an account. Delete `.local/` to start over.

## Writing

- Text saves itself 2.5 seconds after the last change, and at once with ⌘/Ctrl+S. Until the server has it, a copy stays in the browser and is offered again after a crash.
- Drop, paste or choose images. Compare the sizes, describe the image, insert it. ⌘/Ctrl+B and ⌘/Ctrl+K format text.
- If someone saved the same article elsewhere, choose one version. The other stays in the history.
- Every manual save is a revision; autosave adds one at most every ten minutes. Restoring adds a new revision and removes nothing.
- “+ 한국어” under Details starts a linked translation with empty text.

## Publishing

| State | Next |
|---|---|
| Draft | *Request review* validates schema, links, media, sources, duplicates, translations and licence. Errors keep it a draft |
| In review | Open each source and confirm it, then *Approve* |
| Approved | *Publish*, or *Publish approved* in the list to release several with one build |
| Publishing | Locked until the site reports the exact approved text |
| Published | Editing starts a new draft; the public version stays until the next publish |
| Withdrawn | The page returns 404, and media used nowhere else becomes private. *Back to draft* starts over |

Approval covers one exact text. Any edit removes it.

Publishing opens a pull request, waits for the required checks, merges, and then compares `/news/manifest.json` with the approved content. If a check fails, the pull request is closed, the live site is unchanged and the article returns to Approved with the reason. Progress moves only while an admin page is open; closing it pauses the job and opening it again continues it.

To undo a published change, restore the earlier revision and publish it. In an emergency, revert the commit on `main` or roll back the deployment in Cloudflare.

## Media

Images are optimized in the browser before upload, in a worker that can be cancelled. The server inspects every file again and refuses what does not comply. Originals are not kept.

| Purpose | Limit |
|---|---|
| Cover | 1920 px, 1 MB, plus a 640 px thumbnail (200 KB) |
| Article image | 1600 px, 1 MB; lossless graphics 2 MB; animation 5 MB, unchanged |
| SVG | 256 KB, rebuilt from allowed elements; scripts, styles and external references are refused |
| Captions (VTT, SRT) | 1 MB |
| PDF | 15 MB, without scripts or actions |
| Clip (MP4, WebM, MP3) | 20 MB and a reason. Use YouTube for video |

Source images may have up to 60 megapixels and 60 MB. Location and camera data are removed. HEIC is refused because Chrome and Firefox cannot decode it; export a JPEG.

The same file is stored once. A file is private until an article using it is published. To delete one, move it to the trash; that is possible only when no current or published article uses it, and permanent deletion only seven days later. The library warns when an old revision still uses it.

Files are named after their content and cached for a year in browsers and five minutes at the edge. **A withdrawn file can therefore remain in caches that already have it.** For anything urgent, also purge the URL in Cloudflare.

### Measured results

Chrome on an Apple Silicon Mac, 2026-12-28, through the real editor, including the duplicate check. Quality compares the result with the original scaled to the same size; memory is the growth of Chrome's renderer and GPU processes. One run per file, so treat times as an indication.

| Source | Purpose | Before → after | Saved | Final size | Time | PSNR / SSIM | Memory | Uploads |
|---|---|---|---|---|---|---|---|---|
| Photo, JPEG 12 MP | Article | 2,883 → 196 KB | 93% | 1600×1200 | 0.4 s | 40.7 dB / 0.981 | +78 MB | 1 |
| Photo, JPEG 12 MP | Cover | 2,883 → 249 KB | 91% | 1920×1440 | 0.8 s | 41.2 dB / 0.982 | +58 MB | 2 |
| Photo, JPEG 48 MP | Article | 7,761 → 190 KB | 98% | 1600×1200 | 0.9 s | 40.9 dB / 0.982 | +185 MB | 1 |
| Photo, PNG 5 MP | Article | 7,868 → 175 KB | 98% | 1600×1000 | 0.8 s | 40.5 dB / 0.981 | +14 MB | 1 |
| Screenshot, PNG | Article | 79 → 34 KB | 57% | 1440×1466 | 0.2 s | 49.8 dB / 1.000 | +36 MB | 1 |
| Small JPEG | Article | 134 → 59 KB | 56% | 800×600 | 0.1 s | 39.7 dB / 0.980 | +9 MB | 1 |
| A photo used before | Article | | | | | | | 0 |

Phones were not measured on real hardware.

A test site with 1,000 generated articles built in 3.4 s. Its search index was 134 KB before compression, and a search took about 35–70 ms.

## Security

- Every API route checks the identity on the server. Production accepts only a Cloudflare Access token whose signature, issuer, audience and expiry are valid and whose email is on the allowlist. A hidden URL is not relied on.
- Changes need a same-origin request with a custom header, which another site cannot send.
- Automation has its own role: it can only add drafts and media, is rate limited, and must use idempotency keys.
- Markdown cannot produce scripts, frames or remote images. The strict Content-Security-Policy is a second barrier.
- Uploads are identified by their bytes, stripped of metadata, limited while they are read, and served with `nosniff` and a sandbox policy.
- Link checks refuse private addresses, credentials and unusual ports, at every redirect.
- Drafts and unpublished media are never in the build, search index, feeds, sitemap or public repository.
- Reviews, approvals, publishing and deletions are logged with time and person.
- The Worker answers 503 when a setting is missing instead of running with less protection.

## Tests

`npm run check` runs lint, types, both builds and all tests. The storage tests run the R2 adapter against Cloudflare's local R2. `npm run test:e2e` writes and publishes an article in Chrome; `SHOTS=<folder>` also saves screenshots.
