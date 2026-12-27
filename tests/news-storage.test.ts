import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import { PreconditionFailed, type StorageAdapter } from '../admin/server/storage';
import { LocalStorageAdapter } from '../admin/server/storage-local';
import { type R2BucketLike, R2StorageAdapter } from '../admin/server/storage-r2';

/** One contract for both adapters. R2 runs in Cloudflare's own local runtime. */
function contract(name: string, open: () => Promise<{ storage: StorageAdapter; close: () => Promise<void> }>) {
  describe(name, () => {
    let storage: StorageAdapter;
    let close: () => Promise<void>;
    before(async () => ({ storage, close } = await open()));
    after(() => close());

    test('stores bytes, type and a Unicode summary', async () => {
      const body = new Uint8Array([0, 10, 255, 10]);
      const { etag } = await storage.put('media/a.webp', body, { contentType: 'image/webp', summary: { title: '제목 🎬', n: 1 } });
      const found = await storage.get('media/a.webp');
      assert.deepEqual([...found!.body], [...body]);
      assert.deepEqual([found!.etag, found!.size, found!.contentType, found!.summary], [etag, 4, 'image/webp', { title: '제목 🎬', n: 1 }]);
      assert.deepEqual((await storage.head('media/a.webp'))!.summary, { title: '제목 🎬', n: 1 });
      assert.deepEqual([...(await storage.get('media/a.webp', { offset: 1, length: 2 }))!.body], [10, 255]);
      assert.equal(await storage.get('media/none'), null);
      assert.equal(await storage.head('media/none'), null);
    });
    test('conditional writes allow exactly one winner', async () => {
      const { etag } = await storage.put('c/one.json', '1', { ifMatch: null });
      await assert.rejects(storage.put('c/one.json', '2', { ifMatch: null }), PreconditionFailed);
      await storage.put('c/one.json', '2', { ifMatch: etag });
      await assert.rejects(storage.put('c/one.json', '3', { ifMatch: etag }), PreconditionFailed);
      await assert.rejects(storage.put('c/missing.json', '3', { ifMatch: etag }), PreconditionFailed);
      const race = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => storage.put('c/race.json', String(i), { ifMatch: null })));
      assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    });
    test('lists by prefix with summaries, and deletes', async () => {
      for (let i = 0; i < 5; i++) await storage.put(`list/${i}.json`, 'x', { summary: { i } });
      await storage.put('list-other/1.json', 'x');
      assert.deepEqual((await storage.list('list/')).map((o) => o.summary), [0, 1, 2, 3, 4].map((i) => ({ i })));
      await storage.delete('list/0.json');
      await storage.delete('list/0.json');
      assert.equal((await storage.list('list/')).length, 4);
    });
    test('refuses path-like keys', async () => {
      for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', 'a/./b', '', 'a\0b', 'a\\..\\b', '.env'])
        for (const run of [() => storage.get(key), async () => storage.put(key, 'x'), async () => storage.delete(key), () => storage.head(key)])
          await assert.rejects(async () => run(), /Invalid storage key/, JSON.stringify(key));
    });
  });
}

contract('LocalStorageAdapter', async () => {
  const root = await mkdtemp(join(tmpdir(), 'frillab-storage-'));
  return { storage: new LocalStorageAdapter(root), close: () => rm(root, { recursive: true, force: true }) };
});

contract('R2StorageAdapter', async () => {
  const root = await mkdtemp(join(tmpdir(), 'frillab-r2-'));
  const config = join(root, 'wrangler.json');
  await writeFile(config, JSON.stringify({ name: 'storage-test', compatibility_date: '2026-12-01', r2_buckets: [{ binding: 'BUCKET', bucket_name: 'test' }] }));
  const proxy = await getPlatformProxy<{ BUCKET: R2BucketLike }>({ configPath: config, persist: false });
  return {
    storage: new R2StorageAdapter(proxy.env.BUCKET),
    close: async () => {
      await proxy.dispose();
      await rm(root, { recursive: true, force: true });
    },
  };
});
