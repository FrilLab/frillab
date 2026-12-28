import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { bodyOf, open, saved } from './setup';

let t: Awaited<ReturnType<typeof open>>;

describe('no text is lost', () => {
  before(async () => {
    t = await open();
    await t.signIn();
    await t.page.goto(t.server.url + '/admin/news/new');
    await t.page.getByLabel('Title', { exact: true }).fill('Resilient');
    await t.page.getByLabel('Summary').fill('A summary');
    await t.page.getByLabel('Category').selectOption('engineering');
    await t.page.getByLabel('Topic').selectOption('devtools');
    await bodyOf(t.page).fill('First');
    await saved(t.page);
  });
  after(() => t?.close());
  afterEach(() => t.context.setOffline(false));

  test('an edit elsewhere is a conflict, not a silent overwrite', async () => {
    const other = await t.context.newPage();
    await other.goto(t.page.url());
    await bodyOf(other).fill('From the other tab');
    await saved(other);
    await bodyOf(t.page).fill('From this tab');
    await t.page.getByText('This article was changed elsewhere.').waitFor();
    await t.shot('conflict');
    await t.page.getByRole('button', { name: 'Load the other version' }).click();
    await t.page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.body-input')?.value.startsWith('From the other tab'));
    await other.close();
  });

  test('unsaved text survives a lost connection and a reload', async () => {
    await t.context.setOffline(true);
    await bodyOf(t.page).fill('Typed while offline');
    await t.page.getByTestId('save-state').filter({ hasText: 'Not saved' }).waitFor();
    await t.context.setOffline(false);
    t.page.once('dialog', (dialog) => void dialog.accept());
    await t.page.reload();
    await t.page.getByText('Unsaved changes from this browser were found.').waitFor();
    await t.page.getByRole('button', { name: 'Restore' }).click();
    assert.equal(await bodyOf(t.page).inputValue(), 'Typed while offline');
    await saved(t.page);
  });

  test('a new article written offline is offered again', async () => {
    const other = await t.context.newPage();
    await other.goto(t.server.url + '/admin/news/new');
    await bodyOf(other).waitFor();
    await t.context.setOffline(true);
    await bodyOf(other).fill('Never reached the server');
    await other.getByTestId('save-state').filter({ hasText: 'Not saved' }).waitFor();
    await t.context.setOffline(false);
    await other.close();
    const later = await t.context.newPage();
    await later.goto(t.server.url + '/admin/news/new');
    await later.getByRole('button', { name: 'Restore' }).click();
    assert.equal(await bodyOf(later).inputValue(), 'Never reached the server');
    await saved(later);
    await later.close();
  });

  test('text typed while the server answers is kept and saved', async () => {
    await t.page.route('**/submit', async (route) => {
      await bodyOf(t.page).fill('Typed while waiting');
      await route.continue();
    });
    await t.page.getByRole('button', { name: 'Request review' }).click();
    await t.page.getByTestId('save-state').filter({ hasText: 'Unsaved' }).waitFor();
    await saved(t.page);
    await t.page.unroute('**/submit');
    const id = t.page.url().split('/').at(-1);
    const stored = await (await t.context.request.get(`${t.server.url}/admin/api/articles/${id}`)).json();
    assert.deepEqual([stored.body, stored.article.status], ['Typed while waiting\n', 'draft']);
  });

  test('a page opened before a deployment still opens articles', async () => {
    const old = await t.context.newPage();
    await old.goto(t.server.url + '/admin/news');
    let missing = 0;
    await old.route('**/assets/editor-*.js', (route) => (missing++ ? route.continue() : route.fulfill({ status: 404, body: '' })));
    await old.getByRole('link', { name: 'Resilient' }).click();
    await bodyOf(old).waitFor();
    assert.equal(missing, 2, 'loaded again once');
    await old.close();
  });
});
