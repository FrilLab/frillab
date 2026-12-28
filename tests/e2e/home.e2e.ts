import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { open } from './setup';

let t: Awaited<ReturnType<typeof open>>;
const entries = Array.from({ length: 7 }, (_, i) => ({
  url: '/ko/news/article-' + i, title: 'Article ' + i, description: '', category: 'News', topic: 'Security', date: '2026-12-28T00:00:00Z', day: 'Dec 28, 2026',
  tags: [], thumb: null, languages: i === 0 ? ['ko'] : ['en', 'ko'], ...(i === 0 ? { language: 'ko' } : {}),
}));

describe('the latest news on the home page', () => {
  before(async () => {
    t = await open();
    t.watch(t.page);
  });
  after(() => t?.close());

  test('five articles at most, asked for once in five minutes', async () => {
    let asked = 0;
    await t.page.clock.install();
    await t.page.route('**/news/search.json', (route) => (asked++, route.fulfill({ json: entries })));
    const rows = t.page.locator('#news li:has(a)');
    const visit = async (path = '/') => {
      await t.page.goto(t.server.url + path);
      await rows.first().waitFor();
    };
    await visit();
    assert.equal(await rows.count(), 5);
    const first = rows.first().getByRole('link');
    assert.deepEqual([await first.getAttribute('href'), await first.getAttribute('lang')], ['/ko/news/article-0', 'ko']);
    assert.deepEqual([await rows.nth(0).locator('span').last().innerText(), await rows.nth(1).locator('span').last().innerText()], ['Korean', 'English/Korean']);
    await visit();
    assert.equal(asked, 1, 'the second visit uses what the browser kept');
    await visit('/ko');
    assert.equal(asked, 2, 'each language has its own list');
    assert.equal(await rows.nth(1).locator('span').last().innerText(), '영어/한국어');
    await t.page.clock.fastForward('05:01');
    await visit();
    assert.equal(asked, 3, 'old news are asked for again');
    assert.deepEqual(t.problems, []);
  });

  test('without the list, or without storage, the page still works', async () => {
    // Its own context, because the other test sets the clock of its own.
    const context = await t.browser.newContext({ locale: 'en-US' });
    const page = await context.newPage();
    // As text: tsx adds a helper to functions, which the page does not have.
    await page.addInitScript({ content: "Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } })" });
    let status = 200;
    await page.route('**/news/search.json', (route) => route.fulfill(status === 200 ? { json: entries } : { status, body: '' }));
    await page.goto(t.server.url + '/');
    await page.locator('#news li a').first().waitFor();
    assert.equal(await page.evaluate('try { localStorage.length } catch (error) { error.message }'), 'blocked');
    status = 503;
    await Promise.all([page.waitForResponse('**/news/search.json'), page.goto(t.server.url + '/')]);
    assert.deepEqual(await page.locator('#news li').allInnerTexts(), Array(5).fill('-'), 'empty rows keep the place');
    assert.equal(await page.locator('#news').getByRole('link', { name: 'All news' }).getAttribute('href'), '/news');
    await context.close();
  });
});
