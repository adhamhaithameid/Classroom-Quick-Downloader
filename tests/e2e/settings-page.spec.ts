// filepath: tests/e2e/settings-page.spec.ts
/**
 * The settings in the real build: the popup holds all of them, and the browser
 * opens the same page in a tab. Each setting here must also change what it says.
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const EXTENSION_PATH = path.resolve(__dirname, '../../extension/.output/chrome-mv3');

test.describe('the settings', () => {
  let context: BrowserContext;
  let page: Page;
  let id: string;

  test.beforeAll(async ({}, testInfo) => {
    context = await chromium.launchPersistentContext('', {
      channel: testInfo.project.use.channel ?? 'chromium',
      headless: process.env.E2E_HEADED !== '1',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--no-first-run', '--disable-default-apps'],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 20_000 }));
    id = new URL(worker.url()).host;
  });
  test.beforeEach(async () => {
    page = await context.newPage();
    await page.goto(`chrome-extension://${id}/popup.html#settings`);
  });
  test.afterEach(() => page.close());
  test.afterAll(() => context.close());

  const stored = (key: string): Promise<unknown> => page.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key);

  test('the browser opens this page for the options', async () => {
    expect(await page.evaluate(() => chrome.runtime.getManifest().options_ui?.page)).toBe('popup.html#settings');
    // Chrome puts it in a tab that is empty, or in one that shows the page already.
    await page.goto('about:blank');
    await context.serviceWorkers()[0]!.evaluate(() => chrome.runtime.openOptionsPage());
    const opened = (): Page | undefined => context.pages().find((each) => each.url().endsWith('/popup.html#settings'));
    await expect.poll(() => !!opened()).toBe(true);
    await expect(opened()!.getByRole('tab', { name: 'Advanced' })).toBeVisible();
    if (opened() !== page) await opened()!.close();
  });

  test('a switch and a menu stay after a reload', async () => {
    await page.getByRole('tab', { name: 'Classroom' }).click();
    await page.getByRole('switch', { name: 'Comment flags' }).click();
    await page.getByRole('tab', { name: 'Downloads' }).click();
    await page.getByLabel('A zip has folders for').selectOption('post');
    await expect.poll(() => stored('zipFolders')).toBe('post');
    await page.reload();
    await page.getByRole('tab', { name: 'Classroom' }).click();
    await expect(page.getByRole('switch', { name: 'Comment flags' })).not.toBeChecked();
  });

  test('the settings travel in a file, and a strange file is refused', async () => {
    await page.getByRole('tab', { name: 'Downloads' }).click();
    await page.getByLabel('Folder', { exact: true }).fill('Uni');
    await page.getByLabel('Folder', { exact: true }).press('Enter');
    await expect.poll(() => stored('downloadFolder')).toBe('Uni');
    await page.getByRole('tab', { name: 'Advanced' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    const file = await download.path();
    expect(JSON.parse(readFileSync(file, 'utf8')).settings.downloadFolder).toBe('Uni');
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect.poll(() => stored('downloadFolder')).toBe('');
    const choose = async (files: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import' }).click()]);
      await chooser.setFiles(files);
    };
    await choose({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(page.getByText('This is not a settings file.')).toBeVisible();
    await choose(file);
    await expect.poll(() => stored('downloadFolder')).toBe('Uni');
  });

  test('another language comes at once, also right to left', async () => {
    await page.getByLabel('Language', { exact: true }).selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await page.locator('#cqd-settings select:has(option[value="en"])').selectOption('en');
    await expect(page.getByRole('tab', { name: 'General' })).toBeVisible();
  });

  test('every tab fits the width of the popup', async () => {
    await page.setViewportSize({ width: 360, height: 600 });
    for (const tab of await page.getByRole('tab').all()) {
      await tab.click();
      expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.cqd-tab-panel *')].map((el) => el.getBoundingClientRect().right)))).toBeLessThanOrEqual(360);
      expect(await page.evaluate(() => document.querySelector('.cqd-app')!.scrollLeft)).toBe(0);
      await expect(tab).toBeInViewport({ ratio: 1 });
    }
  });
});
