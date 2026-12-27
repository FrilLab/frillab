import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { startLocal } from '../../admin/server/local';

/** SHOTS=<folder> also writes screenshots for design review. */
const shots = process.env.SHOTS;

/** A private server and browser, so test files can run side by side. */
export async function open({ site = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'frillab-e2e-'));
  if (shots) await mkdir(shots, { recursive: true });
  const server = await startLocal({
    root, port: 0, adminKey: 'key', automationToken: 'auto', links: { check: async () => [] },
    // Vite allows one build per project at a time, so only one test file may build the site.
    ...(site ? {} : { build: async () => {} }),
  });
  // One after the other: a failed start must not leave the other half running.
  const browser = await chromium.launch({ channel: 'chrome' }).catch(async (error) => {
    await server.close();
    throw error;
  });
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(6_000);
  const page = await context.newPage();
  const problems: string[] = [];
  return {
    server, browser, context, page, problems,
    watch: (p: Page) => {
      p.on('pageerror', (e) => problems.push('page: ' + e.message));
      p.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text()));
    },
    shot: async (name: string, p = page) => {
      if (shots) await p.screenshot({ path: join(shots, name + '.png'), fullPage: true });
    },
    signIn: async (p = page, role: 'admin' | 'editor' | 'author' = 'admin') => {
      await p.goto(server.url + '/admin/news');
      await p.getByLabel('Access key').fill('key');
      await p.getByLabel('Role').selectOption(role);
      await p.getByRole('button', { name: 'Sign in' }).click();
      await p.getByRole('heading', { name: 'Articles' }).waitFor();
    },
    close: async () => {
      await browser.close();
      await server.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
export const saved = (p: Page) => p.getByTestId('save-state').filter({ hasText: /^Saved$/ }).waitFor();
export const bodyOf = (p: Page) => p.getByRole('textbox', { name: 'Body', exact: true });
