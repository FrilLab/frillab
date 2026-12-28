# News operations

Write, review and publish in the admin; readers get the pages at `/news`, `/ko/news` and `/ja/news` a moment later. No pull request, build or deployment is involved. How to write is described in the [writing guide](CONTENT.md), the format in [News content format](NEWS_CONTENT.md), the production setup in [News on Cloudflare](NEWS_CLOUDFLARE.md).

## How it fits together

```
cms.frillab.com ─► Cloudflare Access ─► admin ─┬─► D1  articles, revisions, people, approvals, log, public index
                                               └─► R2  text of each revision, public HTML, media
                                                        ▲
frillab.com/news, /media, /sitemap.xml ─► cache ─► public site (reads published rows only)
frillab.com, everything else ─► static files, a separate Worker without code
```

Admin and public News are two entrypoints of one Worker, `frillab-admin`, because Cloudflare lets a cache be cleared only by the Worker that owns it. Only the public entrypoint has a cache. It has no session and no way to ask for a draft.

- **D1 is authoritative** for everything except the text. Frontmatter exists only in imports, exports and the published files, where the server writes it.
- **Every revision is one immutable R2 object.** An object is written first and the D1 row after it. If either fails, the previous version stays, and the unused object is removed after an hour.
- **Publishing has one moment.** The approved text is rendered to safe HTML, stored under a new key and read back. Then one D1 transaction switches the article, its lists, addresses and media. Before it, readers get the old version; if anything fails, they keep it.
- **Writers name the version they read.** A stale save is refused and its text is filed in the history.

| Folder | Content |
|---|---|
| `news/` | Schema, Markdown, validation, lifecycle and media rules shared by everything else |
| `src/news/` | Public pages, feeds and sitemap, with their script and styles |
| `admin/server/public.ts`, `published.ts`, `publishing.ts` | Public routes; public HTML and index; the publishing transaction |
| `admin/app/`, `admin/server/` | Editor and API |
| `admin/migrations/` | D1 schema |
| `content/` | JSON Schemas, and articles from before the CMS, until they are [imported](NEWS_CLOUDFLARE.md#moving-from-github-publishing) |

## Local use

```sh
npm run admin      # builds, then http://localhost:8788/admin/news. Prints the access key
npm run admin:dev  # the same, and open pages follow code changes
npm run dev        # the homepage alone. Shows News too while one of the above runs
```

This runs the same code as production on Cloudflare's own local D1 and R2, with the same migrations. A new database starts with the articles in `content/`. Sign in with the printed key as administrator, editor or author. *Publish* changes `/news` on the same address at once, so the whole flow can be tried without an account. Data stays in `.local/`, which Git ignores; nothing reaches production. Delete the folder to start over.

With `admin:dev`, changes in `admin/app` appear without losing what is typed, and changes in server code restart the server. Changes to the public pages' own script and styles need `npm run build:admin`.

The test sign-in is not part of the production Worker, which also refuses to run when one of its settings is present. Not covered locally: Cloudflare Access and the shared cache.

## People

| | Author | Editor | Admin |
|---|---|---|---|
| Write, submit and delete own drafts | ✓ | ✓ | ✓ |
| See articles of others | | ✓ | ✓ |
| Change articles of others | | | ✓ |
| Approve, request changes | | others' articles in review | ✓ |
| Publish approved articles | | ✓ | ✓ |
| Withdraw, delete media, manage people | | | ✓ |

An administrator adds people by email under *People*. The first sign-in ties the account to that person's Access identity. Deactivation works from the next request. Nobody can change their own role, so an administrator always remains. Everyone also needs to be allowed in Cloudflare Access.

## Writing

- Text saves itself 2.5 seconds after the last change, and at once with ⌘/Ctrl+S. Until the server has it, a copy stays in the browser and is offered again after a crash.
- Drop, paste or choose images. Compare the sizes, describe the image, insert it. ⌘/Ctrl+B and ⌘/Ctrl+K format text.
- Two views show the same article: *Form*, and *Markdown source* with the frontmatter. The browser remembers the last one. Text that is not a valid document stays on screen with the reason, and is neither applied nor saved until it is corrected.
- Drag the divider between text and preview to resize them; double-click it to centre it. The browser remembers the width.
- A complete document pasted into an untouched new article, in either view, fills all fields. State and times in it are ignored; its ID is used.
- The bin next to an article, or at the top of the editor, deletes a draft with its history. For a published article, administrators get the same button; it withdraws and deletes in one step.
- If someone saved the same article elsewhere, choose one version. The other stays in the history.
- Every manual save is a revision; autosave adds one at most every ten minutes. Restoring adds a new revision and removes nothing.
- The note about AI assistance below an article is on by default. Untick it under Details for text written without AI. For an article from an AI tool, review then shows a warning. Published pages change with the next publish of that article.
- *License* under Details tells readers how they may use the text. New articles start with CC0 (free, no credit); without the AI note, with CC BY 4.0 (free with credit). A choice of your own stays. Older articles show no terms until you choose some and publish again. **CC0 and CC BY cannot be taken back for text already published.** They cover the text, not images or quotations of others.
- Write or drop each language as its own article, then choose the other one under Details, *Same article in another language*. Each keeps its own text and sources; readers get one entry in lists and a language link. Choosing in one of the two is enough. An article that is already public shows the link after it is published again. Files that share a `translationKey` are linked from the start.
- The fold button above the text inserts a part that readers open themselves, for background such as “What is anacron?”. When to use one is in the [writing guide](CONTENT.md).
- *Import Markdown* in the list reads files with frontmatter as drafts, and so does dropping them on the list or on an untouched new article. *Export Markdown* writes one.

## Publishing

| State | Next |
|---|---|
| Draft | *Request review* validates schema, links, media, sources, duplicates, translations and licence. Errors keep it a draft. An administrator can *Publish* directly, with the same checks |
| In review | Open each source and confirm it, then *Approve*, or *Request changes* with a reason |
| Approved | *Publish*, or *Publish approved* in the list to release several together |
| Published | Editing starts a new draft; the public version stays until the next publish |
| Withdrawn | The text is kept. *Back to draft* starts over. Deleting is possible now, or in one step from Published |

Approval covers one exact revision. Any edit removes it.

*Publish*, *Withdraw* and *Delete* finish in one request, for one article or up to 50 together, all or none. If one of them was changed meanwhile, or a step fails, nothing changes and the article stays Approved. Pressing twice publishes once.

To undo a published change, open *History*, restore the earlier revision and publish it. Withdrawing removes the page, its media, its old addresses and its entries in lists, search, feed and sitemap.

### When readers see it

Cloudflare keeps public responses for up to five minutes. Publishing clears them in all locations at once, so a change normally shows within seconds. Browsers always ask again, except for media.

- If clearing fails, the admin says so. D1 is already right, and old copies end within five minutes.
- The same limit holds for a page that was being read from D1 in the very moment of publishing.
- While D1 or R2 is down, cached pages may be shown for up to an hour. Pages that were cleared are not.

## Public site

- Ten articles per page, newest first, with crawlable addresses: `/news/page/2`, `/news/topic/security`, `/news/category/video`. A topic or category appears once it has an article.
- RSS 2.0 at `/news/feed.xml`, `/ko/news/feed.xml` and `/ja/news/feed.xml`: the 30 newest articles. The GUID is the permanent article ID. The earlier address `rss.xml` redirects.
- `sitemap.xml` lists articles with the date of their last published change. Above 1,000 articles it becomes an index of several files.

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

The same file is stored once. A file is private until an article using it is published. To delete one, an administrator moves it to the trash; that is possible only when no current or published article uses it, and permanent deletion only seven days later. The library warns when an old revision still uses it.

Files are named after their content and cached for a year in browsers. **A withdrawn file disappears from the server and Cloudflare's cache, but stays in browsers that already loaded it.**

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

### Requests per page

Counted in the code, for a request the cache cannot answer. A cached page needs none.

| Page | D1 round trips (statements) | R2 reads |
|---|---|---|
| Article | 3 (10 with two tags) | 1 |
| List | 1 (4) | 0 |
| Search, feed | 1 (1) | 0 |
| Sitemap | 3 (3) | 0 |
| Publishing one article | 1 write transaction, plus the checks before it (21) | 2, and 1 write |

With 5,000 articles on Cloudflare's local D1, lists, articles and search took 2–50 ms and publishing 40–80 ms on the same Mac, including the last pages. Lists read ten rows from an index wherever they are; search looks through the index of one language. Response times and CPU use in production have not been measured.

## For other programs

`/news/feed.xml` and `/news/search.json?page=2` (and the same under `/ko` and `/ja`) are public, language-neutral JSON and RSS with permanent IDs or addresses. A newsletter or FrilRemotion can read those today. A push on publishing would be called from `PublishingService.run`, after the transaction. Tools send articles in through the [import contract](NEWS_CONTENT.md#contract-for-ai-and-other-tools).

## Security

- Every API route checks the identity, role and ownership on the server. Production accepts only a Cloudflare Access token whose signature, issuer, audience and expiry are valid, from an active account in D1. Email headers are ignored and nobody gets an account by signing in.
- The admin answers only on its own address; `workers.dev` and preview addresses are off.
- An article of someone else looks like a missing one to an author.
- Changes need a same-origin request with a custom header, which another site cannot send. There is no CORS.
- Automation has its own role: it can only add drafts and media, cannot approve or publish, is rate limited, and must use idempotency keys.
- Markdown cannot produce scripts, frames or remote images. The strict Content-Security-Policy is a second barrier.
- Uploads are identified by their bytes, stripped of metadata, limited while they are read, and served with `nosniff` and a sandbox policy.
- Link checks refuse private addresses, credentials and unusual ports, at every redirect.
- Admin responses cannot be cached publicly: their entrypoint has no cache.
- The public site reads only published rows, the revision they name and media marked public. Drafts are never in pages, search, feeds or the sitemap. Cookies and unknown query parameters are dropped before the cache.
- Search is limited per reader address, because its addresses are endless.
- Reviews, approvals, publishing, deletions and changes to people are logged with time and person, in the same transaction.
- The Worker answers 503 when a setting is missing or malformed instead of running with less protection.

## Tests

`npm run check` runs lint, types, both builds and all tests. The API tests run against Cloudflare's local D1, the storage tests against its local R2, and the bundled Worker in Cloudflare's runtime. `npm run test:e2e` writes, reviews, publishes and withdraws in Chrome with all three roles; `SHOTS=<folder>` also saves screenshots.
