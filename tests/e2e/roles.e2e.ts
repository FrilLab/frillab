import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { bodyOf, open, saved } from './setup';

let t: Awaited<ReturnType<typeof open>>;
const people: Record<string, Page> = {};

describe('people with different roles', () => {
  before(async () => {
    t = await open({ site: false });
    for (const role of ['admin', 'editor', 'author'] as const) {
      const context = await t.browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
      context.setDefaultTimeout(6_000);
      people[role] = await context.newPage();
      await t.signIn(people[role], role);
    }
  });
  after(() => t?.close());

  test('an author writes and asks for review, an editor asks for changes', async () => {
    const { author, editor } = people;
    assert.deepEqual(await author.locator('.admin-header nav a').allInnerTexts(), ['Articles', 'Media']);
    await author.getByRole('link', { name: 'New article' }).click();
    await author.getByLabel('Title', { exact: true }).fill('From an author');
    await author.getByLabel('Summary').fill('A summary');
    await author.getByLabel('Category').selectOption('engineering');
    await author.getByLabel('Topic').selectOption('devtools');
    await bodyOf(author).fill('Text');
    await saved(author);
    assert.equal(await author.getByRole('button', { name: 'Publish', exact: true }).count(), 0);
    await author.getByRole('button', { name: 'Request review' }).click();
    await author.locator('[data-status="review"]').waitFor();

    await editor.reload();
    await editor.getByRole('link', { name: 'From an author' }).click();
    await editor.getByText('Read only').waitFor();
    assert.equal(await bodyOf(editor).isEditable(), false);
    await editor.getByRole('button', { name: 'Request changes' }).click();
    await editor.getByLabel('What should change?').fill('Name the version.');
    await t.shot('request-changes', editor);
    await editor.getByRole('button', { name: 'Send' }).click();
    await editor.locator('.editor-state [data-status="draft"]').waitFor();

    await author.reload();
    await author.getByText('Changes requested: Name the version.').waitFor();
    await t.shot('changes-requested', author);
  });

  test('an administrator publishes a draft in one step, after confirming its sources', async () => {
    const { admin } = people;
    await admin.getByRole('link', { name: 'New article' }).click();
    await admin.getByLabel('Title', { exact: true }).fill('Direct');
    await admin.getByLabel('Summary').fill('A summary');
    await admin.getByLabel('Category').selectOption('engineering');
    await admin.getByLabel('Topic').selectOption('devtools');
    await bodyOf(admin).fill('Text');
    await saved(admin);
    const id = admin.url().split('/').at(-1);
    const current = await (await admin.context().request.get(`${t.server.url}/admin/api/articles/${id}`)).json();
    const response = await admin.context().request.put(`${t.server.url}/admin/api/articles/${id}`, {
      headers: { 'if-match': `"${current.etag}"`, origin: t.server.url, 'x-frillab-admin': '1' },
      data: { article: { ...current.article, sources: [{ title: 'Source', url: 'https://example.com/a' }] }, body: 'Text' },
    });
    assert.equal(response.status(), 200, await response.text());
    await admin.reload();
    const publish = admin.getByRole('button', { name: 'Publish', exact: true });
    await publish.click();
    await admin.getByText('Check the sources, then continue.').waitFor();
    assert.equal(await publish.isEnabled(), false);
    await t.shot('confirm-sources', admin);
    await admin.getByRole('checkbox').check();
    await publish.click();
    await admin.locator('[data-status="publishing"]').first().waitFor();
  });

  test('an administrator adds and deactivates people, but not themselves', async () => {
    const { admin } = people;
    await admin.getByRole('link', { name: 'People' }).click();
    await admin.getByLabel('Email').fill('writer@example.com');
    await admin.getByRole('button', { name: 'Add' }).click();
    const row = admin.locator('.record-list li', { hasText: 'writer@example.com' });
    await row.getByText('Not signed in yet').waitFor();
    await row.getByRole('combobox').selectOption('editor');
    await row.getByRole('button', { name: 'Deactivate' }).click();
    await row.getByText('Inactive').waitFor();
    assert.equal(await admin.locator('.record-list li', { hasText: 'admin@localhost' }).getByRole('button').count(), 0);
    await t.shot('users', admin);
  });
});
