import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openLocal } from '../admin/server/local';
import { R2Storage } from '../admin/server/storage-r2';

// R2 in Cloudflare's own local runtime.
let local: Awaited<ReturnType<typeof openLocal>>;
let storage: R2Storage;
before(async () => {
  local = await openLocal(null);
  storage = new R2Storage(local.env.MEDIA_BUCKET);
});
after(() => local?.dispose());

test('stores and reads bytes, whole and in part', async () => {
  const body = new Uint8Array([0, 10, 255, 10]);
  await storage.put('media/images/a.webp', body, 'image/webp');
  assert.deepEqual([...(await storage.get('media/images/a.webp'))!], [...body]);
  assert.deepEqual([...(await storage.get('media/images/a.webp', { offset: 1, length: 2 }))!], [10, 255]);
  assert.equal(await storage.get('media/none'), null);
});

test('an existing object is never overwritten', async () => {
  await storage.put('content/one.md', 'first', 'text/markdown');
  await storage.put('content/one.md', 'second', 'text/markdown');
  assert.equal(new TextDecoder().decode((await storage.get('content/one.md'))!), 'first');
  await storage.delete('content/one.md');
  await storage.delete('content/one.md');
  assert.equal(await storage.get('content/one.md'), null);
});

test('refuses path-like keys', async () => {
  for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', 'a/./b', '', 'a\0b', 'a\\..\\b', '.env'])
    for (const run of [() => storage.get(key), () => storage.put(key, 'x', 'text/plain'), () => storage.delete(key)])
      await assert.rejects(run, /Invalid storage key/, JSON.stringify(key));
});
