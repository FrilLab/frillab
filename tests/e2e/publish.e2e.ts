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
    await t.page.getByLabel('Topic').selectOption('devtools');
    const note = t.page.locator('.preview').getByText('Drafted with AI assistance');
    await note.waitFor();
    await t.page.getByLabel('Drafted with AI assistance').uncheck();
    await note.waitFor({ state: 'hidden' });
    const license = t.page.getByLabel('License');
    assert.equal(await license.inputValue(), 'CC-BY-4.0', 'the suggestion follows the note');
    // Also a choice that equals the suggestion.
    await license.selectOption('all-rights-reserved');
    await license.selectOption('CC-BY-4.0');
    await t.page.getByLabel('Drafted with AI assistance').check();
    assert.equal(await license.inputValue(), 'CC-BY-4.0', 'a choice stays');
    await t.page.getByLabel('Drafted with AI assistance').uncheck();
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
    await reader.getByRole('searchbox').fill('flow browser');
    await reader.locator('[data-results] a').filter({ hasText: 'Browser flow works' }).waitFor();
    await reader.getByRole('searchbox').fill('nothing like this');
    await reader.locator('[data-results] a').waitFor({ state: 'detached' });
    await reader.getByRole('searchbox').fill('');
    await reader.getByRole('link', { name: 'Browser flow works' }).click();
    await reader.getByRole('heading', { level: 1, name: 'Browser flow works' }).waitFor();
    assert.equal(await reader.getByText('Drafted with AI assistance').count(), 0, 'the note was turned off');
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
    for (const [name, path] of [['list', '/news'], ['article', '/news/browser-flow-works'], ['ja', '/ja/news'], ['dashboard', '/admin/news'], ['editor', id!], ['media', '/admin/media'], ['users', '/admin/users']]) {
      await p.goto(t.server.url + path);
      await p.locator('h1, .body-input').first().waitFor();
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${path} overflows by ${overflow}px`);
      if (path.startsWith('/admin')) {
        await p.getByText('Loading…').waitFor({ state: 'hidden' });
        for (const link of await p.locator('.admin-header nav a').all()) {
          const box = (await link.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= 360, `${await link.innerText()} is cut off`);
        }
      }
      await t.shot('phone-' + name, p);
    }
    await p.goto(t.server.url + id!);
    await p.getByRole('button', { name: 'Preview' }).click();
    await p.locator('.preview').waitFor();
    assert.equal(await p.locator('.write').isVisible(), false);
    await phone.close();
  });

  test('a published article is withdrawn, and the text stays', async () => {
    await t.page.locator('.article-list a').first().click();
    let question = '';
    t.page.once('dialog', (dialog) => {
      question = dialog.message();
      void dialog.accept();
    });
    await t.page.getByRole('button', { name: 'Withdraw' }).click();
    await t.page.locator('[data-status="archived"]').waitFor({ timeout: 60_000 });
    assert.match(question, /The text is kept/);
    assert.equal((await t.context.request.get(t.server.url + '/news/browser-flow-works')).status(), 404);
    assert.match(await bodyOf(t.page).inputValue(), /^Intro\./);
  });

  test('a public article is deleted from the list, and leaves the site first', async () => {
    await t.page.getByRole('link', { name: 'Articles' }).click();
    await t.page.getByRole('link', { name: 'Browser flow works' }).click();
    await t.page.getByRole('button', { name: 'Back to draft' }).click();
    await t.page.getByRole('button', { name: 'Publish', exact: true }).click();
    await t.page.locator('[data-status="published"]').waitFor({ timeout: 60_000 });
    assert.equal((await t.context.request.get(t.server.url + '/news/browser-flow-works')).status(), 200);
    await t.page.getByRole('link', { name: 'Articles' }).click();
    const row = t.page.locator('.article-list li').filter({ hasText: 'Browser flow works' });
    let question = '';
    t.page.once('dialog', (dialog) => {
      question = dialog.message();
      void dialog.accept();
    });
    await row.getByRole('button', { name: 'Delete article' }).click();
    await row.waitFor({ state: 'detached', timeout: 60_000 });
    assert.match(question, /This article is public/);
    assert.equal((await t.context.request.get(t.server.url + '/news/browser-flow-works')).status(), 404);
  });

  test('nothing violated the content security policy or threw', () => assert.deepEqual(t.problems, []));
});
