import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { png } from '../helpers';
import { bodyOf, open, saved } from './setup';

let t: Awaited<ReturnType<typeof open>>;

const article = readFileSync('content/news/ko/vite-dev-server-rce.md', 'utf8').replaceAll('vite-dev-server-rce', 'pasted-article').replace('2026-12-21-cve-2026-140097', 'pasted');
const sourceOf = (p: Page) => p.getByRole('textbox', { name: 'Markdown source' });
const view = (p: Page, name: string) => p.getByRole('group', { name: 'Writing view' }).getByRole('button', { name });
const paste = (p: Page, text: string) =>
  p.locator('.body-input').evaluate((area, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    area.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
const fresh = async () => {
  await t.page.goto(t.server.url + '/admin/news/new');
  await t.page.locator('.body-input').waitFor();
};

describe('the Markdown source view', () => {
  before(async () => {
    t = await open();
    await t.signIn();
    t.watch(t.page);
  });
  after(() => t?.close());

  test('a whole document pasted into a new article fills every field', async () => {
    await fresh();
    await paste(t.page, '```markdown\n' + article + '```');
    assert.equal(await t.page.locator('.title-input').inputValue(), 'Vite 개발 서버 네트워크 노출 시 원격 코드 실행 주의');
    assert.equal(await t.page.getByLabel('Tags').inputValue(), 'vite');
    assert.match(await bodyOf(t.page).inputValue(), /^## 요약/);
    // The document names no terms, so nobody has chosen any, whatever happens to the note.
    const license = t.page.getByLabel('License', { exact: true });
    assert.equal(await license.inputValue(), '');
    await t.page.getByLabel('AI의 도움으로').uncheck();
    await t.page.getByLabel('AI의 도움으로').check();
    assert.equal(await license.inputValue(), '');
    await saved(t.page);
    assert.match(t.page.url(), /\/pasted-article-ko$/);
  });

  test('both views show the same article, and the choice is remembered', async () => {
    await view(t.page, 'Markdown source').click();
    const text = await sourceOf(t.page).inputValue();
    assert.match(text, /^---\nschemaVersion: 1\nid: pasted-article-ko\n[\s\S]*\n---\n\n## 요약/);
    await t.shot('source');
    await sourceOf(t.page).fill(text.replace(/^title: .*$/m, 'title: 원문에서 고친 제목').replace('topic: security\n', ''));
    await t.page.locator('.preview h1').filter({ hasText: '원문에서 고친 제목' }).waitFor();
    await saved(t.page);
    await t.page.reload();
    assert.match(await sourceOf(t.page).inputValue(), /title: 원문에서 고친 제목/);
    await view(t.page, 'Form').click();
    assert.equal(await t.page.locator('.title-input').inputValue(), '원문에서 고친 제목');
    await t.page.locator('.details summary').click();
    assert.equal(await t.page.getByLabel('Topic').inputValue(), '');
  });

  test('text with a mistake is kept on screen, named, and never saved', async () => {
    await view(t.page, 'Markdown source').click();
    const good = await sourceOf(t.page).inputValue();
    await sourceOf(t.page).fill(good.replace('category: news', 'category: nonsense'));
    await t.page.getByText('Not applied or saved until this is fixed').waitFor();
    await t.shot('source-broken');
    assert.equal(await t.page.getByTestId('save-state').innerText(), 'Not saved');
    assert.ok(await t.page.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
    t.page.once('dialog', (dialog) => void dialog.dismiss());
    await view(t.page, 'Form').click();
    assert.match(await sourceOf(t.page).inputValue(), /category: nonsense/);
    await sourceOf(t.page).fill(good.replace('id: pasted-article-ko', 'id: another-article'));
    await t.page.getByText('This text belongs to another article').waitFor();
    await sourceOf(t.page).fill(good);
    await t.page.getByText('Not applied or saved until this is fixed').waitFor({ state: 'hidden' });
    await saved(t.page);
  });

  test('a file is inserted into the body, never into the frontmatter', async () => {
    await sourceOf(t.page).evaluate((area) => (area as HTMLTextAreaElement).setSelectionRange(5, 5));
    await t.page.getByTestId('article-file').setInputFiles({ name: 'chart.png', mimeType: 'image/png', buffer: Buffer.from(png(800, 400, { seed: 7 })) });
    await t.page.locator('.uploads').getByLabel('Alternative text').fill('Chart');
    await t.page.getByRole('button', { name: 'Insert' }).click();
    await t.page.locator('.preview figure img[alt="Chart"]').waitFor();
    assert.match(await sourceOf(t.page).inputValue(), /!\[Chart\]\(media:[0-9a-f]{32}\.\w+\)\s*$/);
    await saved(t.page);
  });

  test('a pasted document with a mistake opens where it can be corrected', async () => {
    await view(t.page, 'Form').click();
    await fresh();
    await paste(t.page, article.replaceAll('pasted-article', 'second').replace('category: news', 'category: nonsense'));
    await t.page.getByText('Not applied or saved until this is fixed').waitFor();
    assert.match(await sourceOf(t.page).inputValue(), /category: nonsense/);
    t.page.once('dialog', (dialog) => void dialog.accept());
    await view(t.page, 'Form').click();
    assert.equal(await bodyOf(t.page).inputValue(), '');
  });

  test('the ID is fixed from the moment the first save starts', async () => {
    await fresh();
    await view(t.page, 'Markdown source').click();
    const text = (await sourceOf(t.page).inputValue()).replace(/^title: .*$/m, 'title: Saved slowly');
    const id = /^id: (.*)$/m.exec(text)![1];
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await t.page.route('**/admin/api/articles', async (route) => {
      if (route.request().method() === 'POST') await held;
      await route.continue();
    });
    const sending = t.page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/admin/api/articles'));
    await sourceOf(t.page).fill(text);
    await sending;
    await sourceOf(t.page).fill(text.replace(`id: ${id}\n`, 'id: changed-too-late\n'));
    await t.page.getByText('This text belongs to another article').waitFor();
    release();
    await t.page.waitForURL('**/admin/news/' + id);
    await t.page.unroute('**/admin/api/articles');
    await sourceOf(t.page).fill(text.replace('Saved slowly', 'Saved again'));
    await saved(t.page);
    const stored = await (await t.context.request.get(`${t.server.url}/admin/api/articles/${id}`)).json();
    assert.equal(stored.article.title, 'Saved again');
    await view(t.page, 'Form').click();
  });

  test('the divider resizes both panes, by mouse and keyboard', async () => {
    await fresh();
    const divider = t.page.getByRole('separator', { name: 'Resize the panes' });
    const widths = () => t.page.evaluate(() => ['.write', '.preview'].map((s) => document.querySelector(s)!.getBoundingClientRect().width));
    const drag = async (x: number) => {
      const box = (await divider.boundingBox())!;
      await t.page.mouse.move(box.x + box.width / 2, 500);
      await t.page.mouse.down();
      await t.page.mouse.move(x, 500, { steps: 5 });
      await t.page.mouse.up();
    };
    const even = await widths();
    assert.ok(Math.abs(even[0] - even[1]) < 2, even.join());
    await drag(1000);
    const box = (await divider.boundingBox())!;
    assert.ok(Math.abs(box.x + box.width / 2 - 1000) < 3, 'the divider stays under the pointer');
    await t.shot('split-wide');
    const wide = await widths();
    await t.page.mouse.move(400, 500);
    assert.deepEqual(await widths(), wide, 'it stops when the button is released');
    await t.page.reload();
    await divider.waitFor();
    assert.deepEqual(await widths(), wide);
    for (const end of [0, 1440]) {
      await drag(end);
      assert.ok(Math.min(...(await widths())) > 200, 'neither pane disappears');
      await t.shot('split-' + end);
      assert.ok(await t.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    }
    await divider.dblclick();
    assert.deepEqual(await widths(), even);
    await divider.press('ArrowRight');
    assert.ok((await widths())[0] > even[0]);
    await divider.press('Enter');
    assert.deepEqual(await widths(), even);
  });

  test('a draft is deleted from the list and from the editor', async () => {
    await fresh();
    await t.page.getByLabel('Title', { exact: true }).fill('Short lived');
    await saved(t.page);
    t.page.once('dialog', (dialog) => void dialog.accept());
    await t.page.getByRole('button', { name: 'Delete draft' }).click();
    await t.page.getByRole('heading', { name: 'Articles' }).waitFor();
    const row = t.page.locator('.article-list li').filter({ hasText: '원문에서 고친 제목' });
    await row.waitFor();
    assert.equal(await t.page.getByText('Short lived').count(), 0);
    await t.shot('list-delete');
    t.page.once('dialog', (dialog) => void dialog.dismiss());
    await row.getByRole('button', { name: 'Delete draft' }).click();
    assert.equal(await row.count(), 1);
    t.page.once('dialog', (dialog) => void dialog.accept());
    await row.getByRole('button', { name: 'Delete draft' }).click();
    await row.waitFor({ state: 'detached' });
    assert.deepEqual(t.problems, []);
  });
});
