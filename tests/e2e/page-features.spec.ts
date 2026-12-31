// filepath: tests/e2e/page-features.spec.ts
/**
 * PAGE FEATURES, in a real browser: the dark theme, tags on Classwork rows, the
 * large photo, and the download button under "Upcoming" (src/v2/render/page/).
 *
 * The pages use Google's own stylesheets, taken from the captured details page,
 * and the row shape of the live page of December 2026 (tests/simulator). Layout
 * and color decide most of these features, so jsdom cannot test them.
 *
 * SHOTS=<folder> also writes screenshots there.
 */
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const EXTENSION_PATH = path.resolve(__dirname, '../../extension/.output/chrome-mv3');
const CAPTURED = readFileSync(
  path.resolve(__dirname, '../../extension/tests/fixtures/classroom/details-aria-cards-2026-10.html'),
  'utf8',
);
const GOOGLE_STYLES = [...CAPTURED.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
  .map((match) => match[1]!)
  .filter((css) => !css.includes('CQD V2'))
  .map((css) => `<style>${css}</style>`)
  .join('\n');
const HTML_CLASS = /<html[^>]*class="([^"]*)"/.exec(CAPTURED)![1]!;
const BODY_CLASS = /<body[^>]*class="([^"]*)"/.exec(CAPTURED)![1]!;
const PHOTO = 'https://lh3.googleusercontent.com/a/ACg8ocTestPhoto=s40-c-fbw=1';

const day = (offset: number): string => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear() === new Date().getFullYear() ? {} : ({ year: 'numeric' } as const);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year });
};

const doc = (body: string, dir = 'ltr'): string => `<!doctype html>
<html lang="en" dir="${dir}" class="${HTML_CLASS}"><head><meta charset="utf-8"><title>Classroom</title>
<meta name="viewport" content="width=device-width">${GOOGLE_STYLES}</head>
<body class="${BODY_CLASS}" style="margin:0;font-family:Roboto,Arial,sans-serif">${body}</body></html>`;

interface Row { id: string; title: string; date: string; posted?: string; state?: [string, string]; comments?: number; open?: boolean }

const row = (r: Row): string => `<li data-stream-item-id="${r.id}" class="tfGBod TIunU" style="display:block;position:relative;border-bottom:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5)">
  <div class="jWCzBe gmNu1d" style="display:flex;align-items:center;position:relative;height:60px">
    <div class="SFCE1b JUr7jb" role="button" tabindex="0" aria-expanded="${r.open ?? false}" aria-label="${r.title}" style="position:absolute;inset:0"
      onclick="const o=this.getAttribute('aria-expanded')!=='true';this.setAttribute('aria-expanded',o);this.closest('li').querySelector('.panel').style.display=o?'block':'none'"></div>
    <div style="flex:none;width:36px;height:36px;margin:0 16px 0 24px;border-radius:50%;box-sizing:border-box;border:2px solid var(--gm3-sys-color-outline,#747775)"></div>
    <div style="display:flex;align-items:center;flex:1;min-width:0;height:59px">
      <div style="display:flex;flex:1 1 344px;min-width:0"><div style="display:flex;align-items:center;min-width:0">
        <span class="Vu2fZd" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;color:var(--gm3-sys-color-on-surface,#1f1f1f)">${r.title}</span>
        ${r.comments ? `<div class="qCWAqb seqYL" style="width:31px;height:20px"><div class="gmNu1d huI6Cb">${r.comments}</div></div>` : ''}
      </div></div>
      <div class="wCDkmf" style="flex:0 1 210px;margin-left:16px;text-align:end;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--gm3-sys-color-on-surface-variant,#444746)">${r.date}</div>
    </div>
    <div style="flex:none;width:40px;height:40px;margin:0 8px 0 4px"><button type="button" aria-haspopup="menu" aria-expanded="false" aria-label="More options" style="position:relative;width:40px;height:40px;background:none;border:0;color:inherit"><i aria-hidden="true">&#8942;</i></button></div>
  </div>
  <div class="panel" style="display:${r.open ? 'block' : 'none'};padding:16px 24px;background:var(--gm3-sys-color-surface-container,#f0f4f9)">
    <div style="display:flex;justify-content:space-between"><div style="font-size:12px">${r.posted ?? 'Posted Jan 2'}</div>${r.state ? `<div style="font-size:14px;color:${r.state[1]}">${r.state[0]}</div>` : ''}</div>
    <p>Read the instructions.</p>
  </div>
</li>`;

const CLASSWORK = doc(`<main role="main" style="max-width:960px;margin:24px auto;background:var(--gm3-sys-color-surface,#fff)"><ul style="list-style:none;padding:0;margin:0">
${row({ id: 'r1', title: 'Final project proposal', date: `Due ${day(0)}, 11:59 PM` })}
${row({ id: 'r2', title: 'Lab 11 Task', date: 'Due Tomorrow, 11:59 PM' })}
${row({ id: 'r3', title: 'Lab 12 Task', date: `Due ${day(4)}, 11:59 PM` })}
${row({ id: 'r4', title: 'Reading list', date: `Due ${day(9)}` })}
${row({ id: 'r5', title: 'CSC411 SUT Documentation Submission', date: `Due ${day(-24)}`, state: ['Turned in', 'var(--gm3-sys-color-tertiary,#146c2e)'], open: true })}
${row({ id: 'r6', title: 'Lab 10 Task', date: `Due ${day(-18)}`, state: ['Missing', 'var(--gm3-sys-color-error,#b3261e)'], open: true })}
${row({ id: 'r7', title: 'Lab Task (Assignment1)', date: `Due ${day(-8)}`, state: ['Graded', 'inherit'], open: true })}
${row({ id: 'r8', title: 'Bonus Lab', date: `Due ${day(-7)}`, state: ['Turned in late', 'inherit'], open: true })}
${row({ id: 'r9', title: 'lecture 3 (edited)', date: `Edited ${day(-30)}` })}
${row({ id: 'r10', title: 'lecture 4', date: `Edited ${day(-33)}` })}
</ul></main>`);

const file = (id: string): string => `<div class="luto0c" data-attachment-id="${id}" style="position:relative;width:300px;height:80px;margin:8px 0;border:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5);border-radius:12px"><a class="VkhHKd e7EEH nQaZq" aria-label="Attachment: PDF: ${id}.pdf" href="https://drive.google.com/file/d/FIXTURE_FILE_ID_LONG_${id}/view?usp=classroom_web"><div class="YVvGBb VjRxGc">${id}.pdf</div></a></div>`;
const post = (id: string, files: string[]): string => `<div class="n4xnA" data-stream-item-id="${id}" style="position:relative;padding:20px;margin-bottom:20px;border-radius:16px;background:var(--gm3-sys-color-surface-container,#f0f4f9)">
  <div style="display:flex;align-items:center;gap:12px"><div style="position:relative;width:40px;height:40px"><img alt="" src="${PHOTO}" width="40" height="40" style="border-radius:50%"><span style="position:absolute;inset:0"></span></div><div style="flex:1"><div>Ann Teacher</div><div style="font-size:12px">Jan 20</div></div>
  <button aria-haspopup="menu" aria-label="More options" style="width:40px;height:40px"><i aria-hidden="true">&#8942;</i></button></div>
  <p>Lecture ${id}</p>${files.map(file).join('')}</div>`;

const stream = (dir = 'ltr'): string => doc(`<main role="main" style="max-width:1000px;margin:24px auto;display:flex;gap:24px">
  <aside style="flex:none;width:196px"><div id="upcoming" style="border:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5);border-radius:8px;padding:16px"><h2 style="font-size:16px;margin:0 0 12px">Upcoming</h2><div>Woohoo, no work due soon!</div><a href="/a/not-turned-in/all">View all</a></div></aside>
  <section id="posts" style="flex:1">${post('s1', ['alpha', 'beta'])}${post('s2', ['gamma'])}</section></main>`, dir);

let context: BrowserContext;
let html = '';

async function open(url: string, body: string, settings: Record<string, unknown> = {}): Promise<Page> {
  html = body;
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(async (values) => {
    await chrome.storage.local.set({
      extensionEnabled: true, classroomTheme: 'light', photoZoomEnabled: true, dueDatesEnabled: true, statusTagsEnabled: true, downloadAllEnabled: true, ...values,
    });
  }, settings);
  const page = await context.newPage();
  await page.goto(url);
  return page;
}
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: process.env.E2E_HEADED !== '1',
    viewport: { width: 1200, height: 900 },
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--no-first-run'],
  });
  await context.route(/^https:\/\//, (route) => {
    const { hostname } = new URL(route.request().url());
    if (hostname === 'classroom.google.com' && route.request().resourceType() === 'document') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    if (hostname === 'lh3.googleusercontent.com') {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#7fb3a0"/><circle cx="5" cy="4" r="2" fill="#fff"/><circle cx="5" cy="10" r="4" fill="#fff"/></svg>',
      });
    }
    return route.fulfill({ status: 204, body: '' });
  });
});
test.afterAll(() => context.close());

const CLASSWORK_URL = 'https://classroom.google.com/w/course1/t/all';
const STREAM_URL = 'https://classroom.google.com/c/course1';
const marks = (page: Page, id: string) => page.locator(`[data-stream-item-id="${id}"] .cqd-mark`);

test('a row says how soon it is due, with a clock for the last two days', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  await expect(marks(page, 'r1')).toHaveText(/^Today · (\d+h ?)?(\d+m)?$/);
  await expect(marks(page, 'r2')).toHaveText(/^Tomorrow · 1d/);
  await expect(marks(page, 'r3')).toHaveText('In 4 days');
  await expect(marks(page, 'r4')).toHaveText('Next week');
  await expect(marks(page, 'r9')).toHaveCount(0);
  await shot(page, 'classwork-light');
  await page.close();
});

test('a row shows the state of the work, and keeps it when it closes', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  await expect(marks(page, 'r5')).toHaveText('Turned in');
  await expect(marks(page, 'r5')).toHaveClass(/cqd-state-good/);
  await expect(marks(page, 'r6')).toHaveClass(/cqd-state-bad/);
  await expect(marks(page, 'r7')).toHaveText('Graded');
  await expect(marks(page, 'r8')).toHaveClass(/cqd-state-late/);
  await page.locator('[data-stream-item-id="r6"] [role="button"]').click({ position: { x: 300, y: 20 } });
  await page.waitForTimeout(500);
  await expect(marks(page, 'r6')).toHaveText('Missing');
  await page.close();
});

test('the page of a post shows the deadline, until it passes', async () => {
  const page = await open('https://classroom.google.com/c/course1/a/post1/details', doc(`<main role="main"><div data-stream-item-id="d1"><h1>Essay</h1><div><span>Ann Teacher</span> <span>Dec 1</span></div><div><span>100 points</span> <span id="due">Due ${day(1)}, 11:59 PM</span></div></div></main>`));
  await expect(marks(page, 'd1')).toHaveText(/^Tomorrow · /);
  await page.evaluate((past) => { document.getElementById('due')!.textContent = past; }, `Due ${day(-1)}`);
  await expect(marks(page, 'd1')).toHaveCount(0);
  await page.close();
});

test('the switches take the tags away at once', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  await expect(marks(page, 'r2')).toHaveCount(1);
  await context.serviceWorkers()[0]!.evaluate(() => chrome.storage.local.set({ dueDatesEnabled: false, statusTagsEnabled: false }));
  await expect(page.locator('.cqd-mark')).toHaveCount(0);
  await expect(page.locator('[data-cqd-due]')).toHaveCount(0);
  await page.close();
});

test('a flag in a row stays clear of the icon, and rows have no frames', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  const badge = page.locator('[data-stream-item-id="r9"] .cqd-flag');
  await expect(badge).toBeVisible();
  const box = (await badge.boundingBox())!;
  const li = (await page.locator('[data-stream-item-id="r9"]').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(li.x + 22); // the icon starts at 24
  await expect(page.locator('[data-stream-item-id="r9"] .cqd-overlay-container')).toHaveCSS('box-shadow', 'none');
  await page.close();
});

test('on a phone a row keeps its title', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(marks(page, 'r2')).toHaveCount(1);
  await shot(page, 'classwork-phone');
  for (const id of ['r1', 'r2', 'r5', 'r6']) {
    const title = (await page.locator(`[data-stream-item-id="${id}"] .Vu2fZd`).first().boundingBox())!;
    expect(title.width, id).toBeGreaterThan(60);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.close();
});

/** Every text on the page against the surface behind it. */
const weakText = (page: Page): Promise<string[]> => page.evaluate(() => {
  const rgba = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = (c: number[]): number => {
    const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const weak: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    if (!el.offsetWidth || getComputedStyle(el).opacity === '0' || el.closest('style, script, .cqd-btn') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim())) continue;
    let back: Element | null = el;
    while (back && !((rgba(getComputedStyle(back).backgroundColor)[3] ?? 1) > 0.5)) back = back.parentElement;
    const [a, b] = [lum(rgba(getComputedStyle(el).color)), lum(back ? rgba(getComputedStyle(back).backgroundColor) : [255, 255, 255])];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 4.5) weak.push(`${el.textContent!.trim().slice(0, 40)} ${ratio.toFixed(1)}`);
  }
  return weak;
});

test('the dark theme turns the page dark, readable, and back', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK, { classroomTheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-cqd-theme', 'dark');
  await expect(page.locator('main')).toHaveCSS('background-color', 'rgb(19, 19, 20)');
  await expect(marks(page, 'r2')).toHaveCount(1);
  expect(await weakText(page)).toEqual([]);
  await shot(page, 'classwork-dark');
  await context.serviceWorkers()[0]!.evaluate(() => chrome.storage.local.set({ classroomTheme: 'light' }));
  await expect(page.locator('main')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await weakText(page)).toEqual([]);
  await page.close();
});

test('old dialogs with fixed colors turn dark too, also in a stylesheet that comes later', async () => {
  const page = await open(CLASSWORK_URL, doc('<main><div class="JPdR6b" id="menu">Copy link</div><div id="late" class="late">Late</div></main>'), { classroomTheme: 'dark' });
  await page.addStyleTag({ content: '#menu { display: block !important; } .late { background: #fff; color: #3c4043; }' });
  await expect(page.locator('#menu')).toHaveCSS('background-color', 'rgb(30, 31, 32)');
  await expect(page.locator('#late')).toHaveCSS('background-color', 'rgb(30, 31, 32)');
  await expect(page.locator('#late')).toHaveCSS('color', 'rgb(196, 199, 197)');
  await context.serviceWorkers()[0]!.evaluate(() => chrome.storage.local.set({ classroomTheme: 'light' }));
  await expect(page.locator('#late')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.close();
});

test('"auto" follows the device', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK, { classroomTheme: 'auto' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-cqd-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveAttribute('data-cqd-theme', 'dark');
  await page.close();
});

test('a photo opens large under a resting mouse, through a click layer', async () => {
  const page = await open(STREAM_URL, stream());
  const photo = (await page.locator('[data-stream-item-id="s1"] img').boundingBox())!;
  await page.waitForTimeout(600);
  await page.mouse.move(photo.x + 20, photo.y + 20, { steps: 3 });
  await expect(page.locator('.cqd-photo')).toHaveClass(/cqd-open/);
  await expect(page.locator('.cqd-photo img')).toHaveAttribute('src', /=s512-c$/);
  await page.waitForTimeout(300);
  await shot(page, 'photo');
  await page.mouse.move(photo.x + 300, photo.y + 200);
  await expect(page.locator('.cqd-photo')).not.toHaveClass(/cqd-open/);
  await page.close();
});

for (const dir of ['ltr', 'rtl']) {
  test(`one button under "Upcoming" downloads every file on the page (${dir})`, async () => {
    const page = await open(STREAM_URL, stream(dir));
    const button = page.locator('#cqd-page-download');
    await expect(button).toContainText('Download all');
    await expect(button).toContainText('3 files');
    const [card, box] = [(await page.locator('#upcoming').boundingBox())!, (await button.boundingBox())!];
    expect(box.y).toBeGreaterThanOrEqual(card.y + card.height);
    expect(Math.abs(box.width - card.width)).toBeLessThan(2);
    // More posts load: the number grows.
    await page.evaluate((more) => document.getElementById('posts')!.insertAdjacentHTML('beforeend', more), post('s3', ['delta']));
    await expect(button).toContainText('4 files');
    await shot(page, `stream-${dir}`);
    await button.click();
    await expect(button).toHaveAttribute('data-state', 'loading');
    await expect(page.locator('[data-stream-item-id="s1"] .cqd-download-btn').first()).not.toHaveAttribute('data-state', 'idle');
    await page.close();
  });
}

test('the settings and the popup hold the theme choice', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  const id = new URL(context.serviceWorkers()[0]!.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/options.html`);
  await options.getByRole('radio', { name: 'Dark' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-cqd-theme', 'dark');
  await shot(options, 'options');
  await options.setViewportSize({ width: 390, height: 1000 });
  expect(await options.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(options, 'options-phone');
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 600 });
  // The popup shows its settings only beside a Classroom tab, and here it is a tab itself.
  await popup.addInitScript(() => {
    const tab = { id: 1, url: 'https://classroom.google.com/c/course1' } as chrome.tabs.Tab;
    chrome.tabs.query = ((_query: unknown, done?: (tabs: chrome.tabs.Tab[]) => void) => (done ? done([tab]) : Promise.resolve([tab]))) as typeof chrome.tabs.query;
  });
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.getByRole('button', { name: 'Open extension settings section' }).click();
  await expect(popup.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await popup.getByRole('radio', { name: 'Light' }).check();
  await expect(page.locator('html')).not.toHaveAttribute('data-cqd-theme', 'dark');
  await popup.getByRole('radio', { name: 'Light' }).scrollIntoViewIfNeeded();
  await popup.waitForTimeout(400);
  await shot(popup, 'popup');
  await Promise.all([page.close(), options.close(), popup.close()]);
});
