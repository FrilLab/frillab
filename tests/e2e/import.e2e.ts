import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import { bodyOf, open, saved } from './setup';

let t: Awaited<ReturnType<typeof open>>;

const markdown = (id: string, extra = '') => `---
schemaVersion: 1
id: ${id}
slug: ${id}
title: Dropped ${id}
description: Written by a tool
category: engineering
topic: security
locale: en
translationKey: ${id}
status: draft
createdAt: "2026-12-28T00:00:00Z"
updatedAt: "2026-12-28T00:00:00Z"
${extra}---

Text of ${id}.
`;
type Dropped = { name: string; text: string };
const drag = (page: Page, on: string, event: 'dragover' | 'drop', files: Dropped[]) =>
  page.locator(on).evaluate((element, { event, files }) => {
    const data = new DataTransfer();
    for (const { name, text } of files) data.items.add(new File([text], name));
    element.dispatchEvent(new DragEvent(event, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, { event, files });

describe('dropping Markdown', () => {
  before(async () => {
    t = await open({ site: false });
    await t.signIn();
    t.watch(t.page);
  });
  after(() => t?.close());

  test('one file on the list opens as a draft', async () => {
    const file = [{ name: 'one.md', text: markdown('drop-one') }];
    await drag(t.page, 'h1', 'dragover', file);
    await t.page.locator('.drop-hint').waitFor();
    await t.shot('drop-hint');
    await drag(t.page, 'h1', 'drop', file);
    await t.page.waitForURL('**/admin/news/drop-one');
    assert.equal(await bodyOf(t.page).inputValue(), 'Text of drop-one.\n');
    assert.equal(await t.page.locator('.drop-hint').count(), 0);
  });

  test('of several files the valid ones are kept and the others named', async () => {
    await t.page.goto(t.server.url + '/admin/news');
    await t.page.getByRole('heading', { name: 'Articles' }).waitFor();
    await drag(t.page, 'h1', 'drop', [
      { name: 'two.md', text: markdown('drop-two') },
      { name: 'wrong.md', text: markdown('drop-wrong', 'verified: true\n') },
      { name: 'photo.png', text: 'not text' },
    ]);
    await t.page.getByRole('link', { name: 'Dropped drop-two' }).waitFor();
    await t.page.getByText('wrong.md · The document does not match the format').waitFor();
    await t.page.getByText('photo.png · Only Markdown files').waitFor();
    assert.equal(await t.page.getByRole('link', { name: 'Dropped drop-wrong' }).count(), 0);
    await t.shot('drop-refused');
  });

  test('an untouched new article takes a file, one with text does not', async () => {
    await t.page.goto(t.server.url + '/admin/news/new');
    await bodyOf(t.page).waitFor();
    await drag(t.page, '.body-input', 'drop', [{ name: 'three.md', text: markdown('drop-three') }]);
    await t.page.waitForURL('**/admin/news/drop-three');
    assert.equal(await bodyOf(t.page).inputValue(), 'Text of drop-three.\n');

    await t.page.goto(t.server.url + '/admin/news/new');
    await bodyOf(t.page).fill('My own words');
    await drag(t.page, '.body-input', 'drop', [{ name: 'four.md', text: markdown('drop-four') }]);
    await t.page.getByText('This file type is not supported').waitFor();
    assert.equal(await bodyOf(t.page).inputValue(), 'My own words');
    await saved(t.page);
    // Chrome logs the one refused import; nothing else may go wrong.
    assert.deepEqual(t.problems.filter((p) => !p.includes('status of 422')), []);
    assert.equal(t.problems.length, 1);
  });
});
