import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import { markdown } from './helpers';

let server: ViteDevServer;
let content: string;
let origin: string;
const get = (path: string) => fetch(origin + path, { redirect: 'manual' });
const save = (title: string) =>
  writeFile(
    join(content, 'news/ko/hello.md'),
    markdown({ id: 'hello', slug: 'hello', translationKey: 'hello', locale: 'ko', category: 'engineering', title, status: 'published', createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', publishedAt: '2026-12-01T00:00:00Z' }, 'Body'),
  );

before(async () => {
  content = await mkdtemp(join(tmpdir(), 'frillab-dev-'));
  await mkdir(join(content, 'news/ko'), { recursive: true });
  await save('첫 제목');
  process.env.NEWS_CONTENT_DIR = content;
  server = await createServer({ logLevel: 'silent', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
  await server.listen();
  const address = server.httpServer!.address();
  assert.ok(address && typeof address === 'object');
  origin = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  await server?.close();
  await rm(content, { recursive: true, force: true });
});

test('the dev server shows the same News pages as production', async () => {
  const list = await (await get('/ko/news')).text();
  assert.ok(list.includes('<html lang="ko">') && list.includes('href="/ko/news/hello"') && list.includes('첫 제목'));
  assert.ok(list.includes('/@vite/client') && list.includes('/src/news/client.ts'));
  assert.ok((await (await get('/ko/news/hello')).text()).includes('<h1'));
  const english = await (await get('/news')).text();
  assert.ok(english.includes('<h1>News</h1>') && english.includes('href="/ko/news/hello"'), 'an untranslated article is still listed');
  assert.equal((await (await get('/ko/news/search.json')).json()).length, 1);
  const slash = await get('/ko/news/?a=1');
  assert.deepEqual([slash.status, slash.headers.get('location')], [307, '/ko/news?a=1']);
  assert.equal((await get('/ko/news/missing')).status, 404);
  assert.ok((await (await get('/ko')).text()).includes('/src/main.tsx'), 'the homepage is untouched');
});

test('an edited article shows after a reload', async () => {
  await save('고친 제목');
  assert.ok((await (await get('/ko/news/hello')).text()).includes('고친 제목'));
});
