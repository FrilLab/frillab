import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { png } from '../helpers';
import { bodyOf, open, saved } from './setup';

let t: Awaited<ReturnType<typeof open>>;

describe('publishing in a browser', () => {
  before(async () => void (t = await open()));
  after(() => t?.close());

  test('sign-in is required and a wrong key is refused', async () => {
    await t.page.goto(t.server.url + '/admin/news');
    await t.page.getByLabel('Access key').fill('wrong');
    await t.page.getByRole('button', { name: 'Sign in' }).click();
    await t.page.getByRole('alert').waitFor();
    await t.shot('login');
    await t.signIn();
    t.watch(t.page);
  });

  test('an article is written, illustrated, approved, published and read', async () => {
    await t.page.getByRole('link', { name: 'New article' }).click();
    await t.page.getByLabel('Title', { exact: true }).fill('Browser flow works');
    await t.page.getByLabel('Summary').fill('Written, reviewed and published in a t.browser.');
    assert.equal(await t.page.getByLabel('URL', { exact: true }).inputValue(), 'browser-flow-works');
    await t.page.getByLabel('Category').selectOption('engineering');
    await t.page.getByTestId('cover-file').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(png(2400, 1350, { seed: 90 })) });
    await t.page.getByLabel('Alternative text').fill('Grey cover');
    await t.page.getByTestId('upload-size').filter({ hasText: '1920×1080' }).waitFor();
    await t.page.getByRole('button', { name: 'Use' }).click();
    await t.page.locator('.cover-row img').waitFor();

    const body = bodyOf(t.page);
    await body.fill('Intro.\n\n## Part\n\n```ts\nconst a = 1;\n```\n\n');
    await saved(t.page);
    assert.match(t.page.url(), /\/admin\/news\/\d{8}-/);
    // A real clipboard paste event with an image file.
    await body.evaluate((area, bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'pasted.png', { type: 'image/png' }));
      area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [...png(400, 300, { seed: 160 })]);
    await t.page.locator('.uploads').getByLabel('Alternative text').fill('Pasted chart');
    await t.shot('editor-upload');
    await t.page.getByRole('button', { name: 'Insert' }).click();
    await t.page.locator('.preview figure img[alt="Pasted chart"], .preview img[alt="Pasted chart"]').first().waitFor();
    assert.match(await body.inputValue(), /!\[Pasted chart\]\(media:[0-9a-f]{32}\.\w+\)/);
    await saved(t.page);
    await t.shot('editor');

    await t.page.getByRole('button', { name: 'Request review' }).click();
    await t.page.getByRole('button', { name: 'Approve' }).click();
    await t.page.getByRole('button', { name: 'Publish', exact: true }).waitFor();
    await t.shot('editor-approved');
    await t.page.getByRole('button', { name: 'Publish', exact: true }).click();
    await t.page.locator('[data-status="published"]').waitFor({ timeout: 60_000 });

    const reader = await t.context.newPage();
    t.watch(reader);
    await reader.goto(t.server.url + '/news');
    await t.shot('list', reader);
    await reader.getByRole('link', { name: 'Browser flow works' }).click();
    await reader.getByRole('heading', { level: 1, name: 'Browser flow works' }).waitFor();
    const images = reader.locator('article img');
    assert.equal(await images.count(), 2);
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await reader.waitForFunction((el) => (el as HTMLImageElement).naturalWidth > 0, await image.elementHandle());
    }
    await t.shot('article', reader);
    await reader.close();
  });

  test('history, media and dashboard pages work with the keyboard', async () => {
    await t.page.getByRole('button', { name: 'History' }).press('Enter');
    await t.page.getByRole('region', { name: 'History' }).getByRole('button').nth(1).press('Enter');
    await t.page.locator('.history-body pre').waitFor();
    await t.shot('history');
    await t.page.getByRole('link', { name: 'Media' }).press('Enter');
    await t.page.locator('.media-grid button').first().press('Enter');
    await t.page.locator('.media-detail').waitFor();
    await t.shot('media');
    await t.page.getByRole('link', { name: 'Articles' }).press('Enter');
    await t.page.getByRole('searchbox').fill('browser flow');
    await t.page.getByRole('link', { name: 'Browser flow works' }).waitFor();
    assert.equal(await t.page.locator('.article-list li').count(), 1);
    await t.shot('dashboard');
  });

  test('phones and dark mode have no overflow and small controls stay tappable', async () => {
    const phone = await t.browser.newContext({ locale: 'en-US', viewport: { width: 360, height: 740 }, colorScheme: 'dark', storageState: await t.context.storageState() });
    const p = await phone.newPage();
    t.watch(p);
    p.setDefaultTimeout(6_000);
    const id = await t.page.locator('.article-list a').first().getAttribute('href');
    for (const [name, path] of [['list', '/news'], ['article', '/news/browser-flow-works'], ['ja', '/ja/news'], ['dashboard', '/admin/news'], ['editor', id!], ['media', '/admin/media']]) {
      await p.goto(t.server.url + path);
      await p.locator('h1, .body-input').first().waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${path} overflows by ${overflow}px`);
      await t.shot('phone-' + name, p);
    }
    await p.goto(t.server.url + id!);
    await p.getByRole('button', { name: 'Preview' }).click();
    await p.locator('.preview').waitFor();
    assert.equal(await p.locator('.write').isVisible(), false);
    await phone.close();
  });

  test('nothing violated the content security policy or threw', () => assert.deepEqual(t.problems, []));
});
