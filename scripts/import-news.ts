import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy, unstable_readConfig } from 'wrangler';
import { createApp } from '../admin/server/app';
import type { Database } from '../admin/server/db';
import { ApiError } from '../admin/server/errors';
import { openLocal } from '../admin/server/local';
import type { BlobStorage } from '../admin/server/storage';
import { type R2BucketLike, R2Storage } from '../admin/server/storage-r2';
import type { Identity } from '../admin/server/users';
import { contentHash, DocumentError, parseDocument } from '../news/document';
import { newsLocales } from '../news/schema';
import { newsHome } from '../src/news/copy';

const repository = resolve(import.meta.dirname, '..');

export type Outcome = {
  file: string;
  /** `new`: would be added. `present`: already there, unchanged. `conflict`: the CMS has something else, which stays. */
  result: 'new' | 'added' | 'present' | 'conflict' | 'failed';
  status?: 'draft' | 'published';
  url?: string;
  title?: string;
  reason?: string;
};

/**
 * Copies articles from files into D1 and R2, and makes the public HTML of those already there. It only ever adds: whatever the CMS already has
 * stays as it is. Each article is one transaction, so it can stop anywhere and simply run again.
 */
export async function importNews({ db, storage, who, folder, apply, report = () => {} }: { db: Database; storage: BlobStorage; who: Identity; folder: string; apply: boolean; report?: (outcome: Outcome) => void }) {
  const { articles, publishing } = createApp({
    db, storage, who, automation: false, siteUrl: '',
    // Added addresses were not public here before, so there is no old copy to clear.
    purge: async () => {},
    auth: { identify: async () => null }, limiter: { take: async () => true }, links: { check: async () => [] }, assets: async () => new Response(null, { status: 404 }),
  } as Parameters<typeof createApp>[0]);
  // Articles that GitHub publishing made public have no HTML yet. They need it before the routes change.
  const waiting = () => publishing.outdated();
  const before = await waiting();
  if (apply && before) await publishing.refresh(before);
  const unready = apply ? await waiting() : 0;
  const outcomes: Outcome[] = [];
  const names = (await Promise.all(newsLocales.map(async (locale) => (await readdir(join(folder, locale)).catch(() => [] as string[])).filter((name) => name.endsWith('.md')).sort().map((name) => `${locale}/${name}`)))).flat();

  const one = async (file: string): Promise<Outcome> => {
    const markdown = await readFile(join(folder, file), 'utf8');
    const doc = parseDocument(markdown);
    const { article } = doc;
    const about = { file, title: article.title, status: article.status as Outcome['status'], url: `${newsHome(article.locale)}/${article.slug}` };
    if (article.status !== 'draft' && article.status !== 'published') return { ...about, result: 'failed', reason: 'status is ' + article.status };
    const existing = await db
      .prepare('SELECT r.content_hash AS hash, p.published_revision_id AS live FROM posts p JOIN post_revisions r ON r.id = p.current_revision_id WHERE p.id = ?')
      .bind(article.id)
      .first<{ hash: string; live: string | null }>();
    if (existing) {
      if (existing.hash !== (await contentHash(doc))) return { ...about, result: 'conflict', reason: 'the CMS has a different version' };
      if (article.status === 'published' && !existing.live) return { ...about, result: 'conflict', reason: 'in the CMS, but not public there' };
      return { ...about, result: 'present' };
    }
    const issues = (await articles.validate(doc, { links: false })).filter((issue) => issue.level === 'error');
    // An unfinished draft may break rules. Another article's address or a missing file is a problem for both.
    const blocking = article.status === 'published' ? issues : issues.filter(({ code }) => code === 'media.missing');
    if (issues.some(({ code }) => code === 'slug.conflict')) return { ...about, result: 'conflict', reason: 'another article has this address' };
    if (blocking.length) return { ...about, result: 'failed', reason: blocking.map(({ code, path }) => `${code} (${path})`).join(', ') };
    if (!apply) return { ...about, result: 'new' };
    await articles.import(who, markdown, (doc, revision) => publishing.adopt(doc.article, doc.body, revision));
    return { ...about, result: 'added' };
  };
  for (const file of names) {
    const outcome = await one(file).catch(
      (error): Outcome => ({ file, result: error instanceof ApiError && error.status === 409 ? 'conflict' : 'failed', reason: error instanceof DocumentError ? error.issues.map((issue) => JSON.stringify(issue)).join(', ') : error instanceof ApiError ? error.code : String(error) }),
    );
    outcomes.push(outcome);
    report(outcome);
  }
  return { outcomes, prepared: before - unready, unready };
}

/** Reads the public site as anyone would: published articles must be there, drafts must not. */
export async function verifyNews(outcomes: Outcome[], site: string, get: typeof fetch = fetch) {
  const problems: string[] = [];
  for (const { url, title, status } of outcomes) {
    if (!url || !title) continue;
    const response = await get(site + url, { redirect: 'manual', headers: { 'cache-control': 'no-cache' } });
    const text = await response.text();
    const shown = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
    if (status === 'published' && (response.status !== 200 || !text.includes(shown))) problems.push(`${url}: ${response.status}, expected the article`);
    if (status === 'draft' && response.status !== 404) problems.push(`${url}: ${response.status}, but it is a draft`);
  }
  return problems;
}

/** The production database and bucket, through the operator's own Wrangler sign-in. */
async function openRemote() {
  const config = unstable_readConfig({ config: join(repository, 'admin/wrangler.jsonc') });
  const folder = await mkdtemp(join(tmpdir(), 'frillab-import-'));
  const configPath = join(folder, 'wrangler.json');
  const remote = <T extends object>(bindings: T[]) => bindings.map((binding) => ({ ...binding, remote: true }));
  await writeFile(configPath, JSON.stringify({ name: config.name, compatibility_date: config.compatibility_date, d1_databases: remote(config.d1_databases), r2_buckets: remote(config.r2_buckets) }));
  const proxy = await getPlatformProxy<{ DB: Database; MEDIA_BUCKET: R2BucketLike }>({ configPath, persist: false });
  return { env: proxy.env, dispose: async () => { await proxy.dispose(); await rm(folder, { recursive: true, force: true }); } };
}

async function main(args: string[]) {
  const flags = ['--apply', '--remote', '--verify'];
  const email = args.includes('--as') ? args[args.indexOf('--as') + 1] : undefined;
  const unknown = args.filter((arg, i) => !flags.includes(arg) && arg !== '--as' && args[i - 1] !== '--as');
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(' ')}. Options: ${flags.join(' ')} --as <email>`);
  const [apply, remote] = [args.includes('--apply'), args.includes('--remote')];
  const { env, dispose } = remote ? await openRemote() : await openLocal(join(repository, '.local/cloudflare'));
  try {
    const { results: admins } = await env.DB.prepare("SELECT id, email FROM users WHERE role = 'admin' AND active = 1 AND (?1 IS NULL OR email = ?1)").bind(email ?? null).all<{ id: string; email: string }>();
    if (admins.length !== 1) throw new Error(admins.length ? 'Several administrators. Choose one with --as <email>.' : 'No active administrator with that address.');
    console.log(`${remote ? 'Production' : 'Local'} · ${apply ? 'writing' : 'dry run, nothing is written'}`);
    if (!(await env.DB.prepare("SELECT 1 AS found FROM sqlite_master WHERE name = 'published_posts'").first())) throw new Error('The tables are missing. Run npm run migrate:admin first.');
    const { outcomes, prepared, unready } = await importNews({
      db: env.DB, storage: new R2Storage(env.MEDIA_BUCKET), who: { id: admins[0].id, role: 'admin', name: admins[0].email }, folder: join(repository, 'content/news'), apply,
      report: ({ result, file, status = '', reason }) => console.log(`${result.padEnd(9)} ${status.padEnd(10)} ${file}${reason ? ' — ' + reason : ''}`),
    });
    const count = (result: Outcome['result']) => outcomes.filter((outcome) => outcome.result === result).length;
    console.log(`\n${outcomes.length} files: ${(['new', 'added', 'present', 'conflict', 'failed'] as const).filter(count).map((result) => `${count(result)} ${result}`).join(', ')}`);
    if (prepared) console.log(`${prepared} published in the CMS before: public HTML ${apply ? 'made' : 'would be made'}`);
    if (unready) console.log(`${unready} published in the CMS have no public HTML. Do not deploy; look at their text in R2 and run this again.`);
    if (count('new') || (!apply && prepared)) console.log('Add --apply to write them.');
    if (count('conflict') || count('failed') || unready) process.exitCode = 1;
    if (args.includes('--verify')) {
      const site = remote ? 'https://frillab.com' : 'http://localhost:' + (process.env.PORT ?? 8788);
      const problems = await verifyNews(outcomes, site);
      console.log(problems.length ? 'Not as expected:\n' + problems.join('\n') : `Checked on ${site}: published articles are there, drafts are not.`);
      if (problems.length) process.exitCode = 1;
    }
  } finally {
    await dispose();
  }
}
if (process.argv[1] === import.meta.filename) await main(process.argv.slice(2));
