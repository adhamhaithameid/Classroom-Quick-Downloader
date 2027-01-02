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
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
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
const PHOTO = 'https://lh3.googleusercontent.com/a-/ALV-ocTestPhoto=s40-c-fbw=1';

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

const file = (id: string): string => `<div class="luto0c" data-attachment-id="${id}" style="position:relative;width:300px;height:80px;margin:8px 0;border:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5);border-radius:12px"><a class="VkhHKd e7EEH nQaZq" aria-label="Attachment: PDF: ${id}.pdf" href="https://drive.google.com/file/d/FIXTURE_FILE_ID_LONG_${id}/view?usp=classroom_web"><div class="YVvGBb VjRxGc">${id}.pdf</div></a></div>`;

interface Row { id: string; title: string; date: string; posted?: string; state?: [string, string]; comments?: number; files?: string[] }

/**
 * What the live page does (December 2026): a closed row holds nothing. After a
 * click it shows a frame with "Loading submission details", then the state, and
 * the files more than a second later. One row is open at a time.
 */
const ROW_SCRIPT = `<style>@media (max-width: 600px) {
  .Vu2fZd { max-width: 100%; } .under-title { display: block !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .column { flex: 0 1 auto !important; width: calc(100% - 128px); }
  .column > div > div { flex-direction: column; align-items: flex-start !important; width: 100%; } .wCDkmf { display: none; }
  li div:has(> .Vu2fZd) { flex-direction: column; align-items: flex-start !important; }
}</style><script>
let ignored = false;
function openRow(toggle) {
  const li = toggle.closest('li');
  if (parent !== window && li.dataset.streamItemId === 'r10' && !ignored) { ignored = true; return; }
  const open = toggle.getAttribute('aria-expanded') !== 'true';
  for (const other of document.querySelectorAll('li > div > [aria-expanded="true"]')) { other.setAttribute('aria-expanded', 'false'); const body = other.closest('li').querySelector('.panel'); if (body) body.style.display = 'none'; }
  toggle.setAttribute('aria-expanded', open);
  toggle.focus();
  const known = li.querySelector('.panel');
  if (known) { known.style.display = open ? 'block' : 'none'; return; }
  const row = JSON.parse(li.dataset.row);
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.cssText = 'padding:16px 24px;background:var(--gm3-sys-color-surface-container,#f0f4f9)';
  const hidden = '<span aria-hidden="true" style="display:block;visibility:hidden;height:0">Estigfend</span>';
  const state = (inner) => row.state ? '<span class="state" data-submission-id="2" data-render-simple-labels="true" style="font-size:14px;color:' + row.state[1] + '">' + inner + '</span>' : '';
  setTimeout(() => {
    panel.innerHTML = '<div style="display:flex;justify-content:space-between"><div style="font-size:12px">' + (row.posted || 'Posted Jan 2') + '</div>' + state(hidden + '<span>Loading submission details</span>') + '</div><p>Read the instructions.</p>';
    li.firstElementChild.after(panel);
  }, 100);
  setTimeout(() => { const el = panel.querySelector('.state'); if (el) el.innerHTML = '<span><span>' + row.state[0] + '</span></span>' + hidden; }, 400);
  setTimeout(() => panel.insertAdjacentHTML('beforeend', row.html), 1600);
}
</script>`;

const row = (r: Row): string => `<li data-stream-item-id="${r.id}" data-row="${JSON.stringify({ ...r, html: (r.files ?? []).map(file).join('') }).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}" class="tfGBod TIunU" style="display:block;position:relative;border-bottom:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5)">
  <div class="jWCzBe gmNu1d" style="display:flex;align-items:center;position:relative;height:60px">
    <div class="SFCE1b JUr7jb" role="button" tabindex="0" aria-expanded="false" aria-label="${r.title}" style="position:absolute;inset:0" onclick="openRow(this)"></div>
    <div style="flex:none;width:36px;height:36px;margin:0 16px 0 24px;border-radius:50%;box-sizing:border-box;${r.state?.[0] === 'Assigned' ? 'background:#d0e4ff' : 'border:2px solid var(--gm3-sys-color-outline,#747775)'}"><div style="position:absolute;width:1px;height:1px;overflow:hidden">${r.state ? 'Completed Assignment' : 'Material'}</div><i aria-hidden="true"></i></div>
    <div class="column" style="display:flex;align-items:center;flex:1;height:59px">
      <div style="display:flex;flex:1 1 344px;min-width:0"><div style="display:flex;align-items:center;min-width:0">
        <span class="Vu2fZd" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;color:var(--gm3-sys-color-on-surface,#1f1f1f)">&#x202a;${r.title}&#x202c;&#x200f;</span>
        <div class="under-title" style="display:none">${r.date}</div>
        ${r.comments ? `<div class="qCWAqb seqYL" style="width:31px;height:20px"><div class="gmNu1d huI6Cb">${r.comments}</div></div>` : ''}
      </div></div>
      <div class="wCDkmf" style="flex:0 1 210px;margin-left:16px;text-align:end;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--gm3-sys-color-on-surface-variant,#444746)">${r.date}</div>
    </div>
    <div style="flex:none;width:40px;height:40px;margin:0 8px 0 4px"><button type="button" aria-haspopup="menu" aria-expanded="false" aria-label="More options" style="position:relative;width:40px;height:40px;background:none;border:0;color:inherit"><i aria-hidden="true">&#8942;</i></button></div>
  </div>
</li>`;

/** The header of a topic on the live page (December 2026): the closed menu holds text too. */
const topic = (id: string, name: string, rows: string): string => `<div role="region" data-topic-id="${id}" aria-label="Topic ${name}">
  <div><div style="display:flex;align-items:center;height:72px;padding:0 24px"><h2 style="margin:0;font-size:22px;font-weight:400;color:var(--gm3-sys-color-on-surface,#1f1f1f)">${name}</h2>
    <div style="display:flex;margin-inline-start:auto;align-items:center"><span style="display:block"><button type="button" aria-expanded="true" aria-label="${name} Topic" style="width:40px;height:40px;border:0;background:none;color:inherit"><i aria-hidden="true">^</i></button></span>
      <div><div style="position:relative"><button type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Topic options" style="width:40px;height:40px;border:0;background:none;color:inherit"><i aria-hidden="true">&#8942;</i></button><div style="height:0;overflow:hidden"><ul data-topic-id="${id}"><li>Copy link</li></ul></div></div></div></div></div></div>
  <div><ol style="list-style:none;padding:0;margin:0">${rows}</ol></div></div>`;

const CLASSWORK = doc(`${ROW_SCRIPT}<nav><a href="/c/course1"><span>Biology</span><span>Spring</span></a></nav><main role="main" style="max-width:960px;margin:24px auto;background:var(--gm3-sys-color-surface,#fff)"><ul style="list-style:none;padding:0;margin:0">
${row({ id: 'r1', title: 'Final project proposal', date: `Due ${day(0)}, 11:59 PM` })}
${row({ id: 'r2', title: 'Lab 11 Task', date: 'Due Tomorrow, 11:59 PM' })}
${row({ id: 'r3', title: 'Lab 12 Task', date: `Due ${day(4)}, 11:59 PM` })}
${row({ id: 'r4', title: 'Reading list', date: `Due ${day(9)}`, state: ['Assigned', 'inherit'] })}
${row({ id: 'r5', title: 'CSC411 SUT Documentation Submission', date: `Due ${day(-24)}`, state: ['Turned in', 'var(--gm3-sys-color-tertiary,#146c2e)'] })}
${row({ id: 'r6', title: 'Lab 10 Task', date: `Due ${day(-18)}`, state: ['Missing', 'var(--gm3-sys-color-error,#b3261e)'] })}
${row({ id: 'r7', title: 'Lab Task (Assignment1)', date: `Due ${day(-8)}`, state: ['Graded', 'inherit'] })}
${row({ id: 'r8', title: 'Bonus Lab', date: `Due ${day(-7)}`, state: ['Turned in late', 'inherit'] })}
</ul>${topic('T1', 'Lectures', [
  row({ id: 'r9', title: 'lecture 3 (edited)', date: `Edited ${day(-30)}`, files: ['kappa'] }),
  row({ id: 'r10', title: 'lecture 4', date: `Edited ${day(-33)}`, files: ['lambda', 'alpha'] }),
  row({ id: 'r11', title: 'Smart home network project with a long name', date: `Due ${day(-5)}, 12:09 AM`, state: ['Missing', 'var(--gm3-sys-color-error,#b3261e)'], files: ['lambda', 'alpha'] }),
].join(''))}</main>`);

const post = (id: string, files: string[]): string => `<div class="n4xnA" data-stream-item-id="${id}" style="position:relative;padding:20px;margin-bottom:20px;border-radius:16px;background:var(--gm3-sys-color-surface-container,#f0f4f9)">
  <div style="display:flex;align-items:center;gap:12px"><div style="position:relative;width:40px;height:40px"><img alt="" src="${PHOTO}" width="40" height="40" style="border-radius:50%"><span style="position:absolute;inset:0"></span></div><div style="flex:1"><div>Ann Teacher</div><div style="font-size:12px">Jan 20</div></div>
  <button aria-haspopup="menu" aria-label="More options" style="width:40px;height:40px"><i aria-hidden="true">&#8942;</i></button></div>
  <p>Lecture ${id}</p>${files.map(file).join('')}</div>`;

const stream = (dir = 'ltr'): string => doc(`<main role="main" style="max-width:1000px;margin:24px auto;display:flex;gap:24px">
  <aside style="flex:none;width:196px"><div id="upcoming" style="border:1px solid var(--gm3-sys-color-outline-variant,#c4c7c5);border-radius:8px;padding:16px"><h2 style="font-size:16px;margin:0 0 12px">Upcoming</h2><div>Woohoo, no work due soon!</div><a href="/a/not-turned-in/all">View all</a></div></aside>
  <section id="posts" style="flex:1">${post('s1', ['alpha', 'beta'])}${post('s2', ['gamma'])}<div style="height:1400px"></div></section></main>
  <script>addEventListener('scroll', () => { if (!document.getElementById('late')) document.getElementById('posts').insertAdjacentHTML('beforeend', ${JSON.stringify(`<div id="late">${post('s3', ['delta'])}</div>`).replaceAll('</', '<\\/')}); });</script>`, dir);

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
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--no-first-run', '--host-resolver-rules=MAP drive.usercontent.google.com 127.0.0.1'],
  });
  await context.route(/^https:\/\//, (route) => {
    const { hostname } = new URL(route.request().url());
    if (hostname === 'classroom.google.com' && route.request().resourceType() === 'document') {
      // A hidden frame asks for the other page of the class.
      const isOther = route.request().frame().parentFrame() !== null;
      const body = isOther ? (route.request().url().includes('/w/') ? CLASSWORK : stream()) : html;
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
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
const marks = (page: Page, id: string) => page.locator(`[data-stream-item-id="${id}"] .cqd-mark:not(.cqd-flag-tag)`);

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

test('closed rows show the state of the work and a download button, and nobody opened them', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  // The user is typing while the class is read.
  await page.evaluate(() => { const box = document.createElement('input'); box.id = 'typing'; document.body.prepend(box); box.focus(); });
  await expect(marks(page, 'r5')).toHaveText('Turned in', { timeout: 20_000 });
  await expect(marks(page, 'r5')).toHaveClass(/cqd-state-good/);
  await expect(marks(page, 'r6')).toHaveClass(/cqd-state-bad/);
  await expect(marks(page, 'r7')).toHaveText('Graded');
  await expect(marks(page, 'r8')).toHaveClass(/cqd-state-late/);
  await expect(marks(page, 'r4')).toHaveText('Next week'); // "Assigned" is no news
  const button = (id: string) => page.locator(`[data-stream-item-id="${id}"] .cqd-download-all-btn`);
  await expect(button('r9')).toContainText('1 file', { timeout: 20_000 });
  await expect(button('r10')).toContainText('2 files');
  await expect(button('r5')).toHaveCount(0);
  await expect(page.locator('li > div > [aria-expanded="true"]')).toHaveCount(0);
  await expect(page.locator('iframe[data-cqd-injected]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('#typing')).toBeFocused();
  // The tag stands after the title, not on the icon.
  const [title, tag] = [(await page.locator('[data-stream-item-id="r5"] .Vu2fZd').boundingBox())!, (await marks(page, 'r5').boundingBox())!];
  expect(tag.x).toBeGreaterThanOrEqual(title.x + title.width);
  await shot(page, 'classwork-closed');

  // One click opens the row, and the file gets its own button.
  await page.locator('[data-stream-item-id="r9"] .SFCE1b').click({ position: { x: 300, y: 20 } });
  await expect(page.locator('[data-stream-item-id="r9"] .cqd-download-btn')).toHaveCount(1);
  await expect(button('r9')).toHaveCount(0);

  // The next visit in this tab reads nothing again.
  await page.reload();
  await expect(button('r10')).toBeVisible({ timeout: 2500 });
  await page.waitForTimeout(2500);
  await page.close();
});

test('a closed row does not wait for the whole class', async () => {
  // The state comes 0.4 s after a row opens, and the files after 1.6 s. The old
  // reader took 8 s and more, because it waited for fixed times between steps.
  const page = await open(CLASSWORK_URL, CLASSWORK);
  const start = Date.now();
  await expect(marks(page, 'r5')).toHaveText('Turned in', { timeout: 4000 });
  await expect(page.locator('[data-stream-item-id="r9"] .cqd-download-all-btn')).toBeVisible({ timeout: 6000 - (Date.now() - start) });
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
  await expect(page.locator('.cqd-mark:not(.cqd-flag-tag)')).toHaveCount(0);
  await expect(page.locator('[data-cqd-due]')).toHaveCount(0);
  await page.close();
});

test('a flag in a row is a tag beside the title, and rows have no frames', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  const flag = page.locator('[data-stream-item-id="r9"] .cqd-flag-tag');
  await expect(flag).toHaveAttribute('aria-label', 'Edited');
  await expect(page.locator('[data-stream-item-id="r9"] .cqd-flag')).toBeHidden();
  const [title, box] = [(await page.locator('[data-stream-item-id="r9"] .Vu2fZd').boundingBox())!, (await flag.boundingBox())!];
  expect(box.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(Math.abs(box.y + box.height / 2 - title.y - title.height / 2)).toBeLessThan(4);
  // The flags have their own switch: they stay when the other tags go.
  await context.serviceWorkers()[0]!.evaluate(() => chrome.storage.local.set({ dueDatesEnabled: false, statusTagsEnabled: false }));
  await expect(page.locator('.cqd-mark:not(.cqd-flag-tag)')).toHaveCount(0);
  await expect(flag).toBeVisible();
  await page.close();
});

test('"Download topic" saves one topic, and the panel shows the queue', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK, { copyrightReminderAcknowledged: true });
  const button = page.locator('[role="region"][data-topic-id="T1"] [data-cqd-covers="topic"]');
  await expect(button).toContainText('Download topic');
  await expect(page.locator('[data-cqd-covers="topic"]')).toHaveCount(1);
  // kappa, lambda, alpha: a file that is in two posts counts once.
  await expect(button).toHaveAttribute('data-cqd-group-count', '3', { timeout: 15_000 });
  const [name, own, arrow] = await Promise.all(['h2', '[data-cqd-covers]', '[aria-expanded="true"]'].map(async (part) => (await page.locator(`[role="region"] ${part}`).first().boundingBox())!));
  expect(own!.x).toBeGreaterThan(name!.x + name!.width);
  expect(own!.x + own!.width).toBeLessThanOrEqual(arrow!.x + 1);
  await button.click();
  const panel = page.locator('.cqd-run-panel');
  await expect(panel.locator('.cqd-run-panel-title')).toHaveText('Biology Spring - Lectures');
  await expect(panel.locator('li')).toHaveCount(3);
  await expect(panel.locator('li').first()).toHaveAttribute('data-mark', /[>+!]/);
  expect(await weakText(page)).toEqual([]);
  await shot(page, 'panel');
  // Everything was known: no page was read again.
  await expect(page.locator('iframe[data-cqd-injected]')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel).toHaveCount(0);
  await expect(button).toHaveAttribute('data-state', 'cancelled');
  await page.close();
});

test('the panel is readable in the dark theme, and full width on a phone', async () => {
  const page = await open(STREAM_URL, stream(), { copyrightReminderAcknowledged: true, classroomTheme: 'dark' });
  await page.locator('#cqd-page-download').click();
  const panel = page.locator('.cqd-run-panel');
  await expect(panel).toContainText('Scanning');
  await expect(panel).toHaveClass(/cqd-theme-dark/);
  await expect(panel.locator('li')).toHaveCount(6, { timeout: 15_000 });
  await page.waitForTimeout(300);
  expect(await weakText(page)).toEqual([]);
  await shot(page, 'panel-dark');
  await page.setViewportSize({ width: 390, height: 800 });
  // Another page of Classroom has no "Download all": the panel goes to the corner.
  await page.evaluate(() => {
    history.pushState(null, '', '/h');
    document.querySelector('main')!.replaceChildren();
  });
  await expect(panel).toHaveAttribute('data-place', 'corner');
  // It slides in there.
  await page.waitForTimeout(300);
  const box = (await panel.boundingBox())!;
  expect([box.x, box.width]).toEqual([0, 390]);
  expect(box.y + box.height).toBeCloseTo(800, 0);
  expect(box.height).toBeLessThanOrEqual(480);
  await shot(page, 'panel-phone');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await page.close();
});

test('on a phone every button is big enough for a finger, and no flag is cut off', async () => {
  const flagged = post('s1', ['alpha', 'beta']).replace('Jan 20', 'Jan 20 (Edited Jan 21)');
  const page = await open(STREAM_URL, doc(`<main role="main" style="padding:0 8px"><section id="posts" style="margin-top:20px">${flagged}</section></main>`));
  await page.setViewportSize({ width: 390, height: 800 });
  const flag = page.locator('.cqd-flag');
  await expect(flag).toBeVisible({ timeout: 10_000 });
  const box = (await flag.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(await flag.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('"Edited"');
  await expect(page.locator('.cqd-btn')).toHaveCount(4);
  for (const button of await page.locator('.cqd-btn').all()) {
    const { width, height } = (await button.boundingBox())!;
    // To a tenth of a pixel: the width can still be in the last frame of its animation.
    expect(Math.round(Math.min(width, height) * 10) / 10, (await button.getAttribute('aria-label'))!).toBeGreaterThanOrEqual(44);
  }
  await shot(page, 'stream-phone');
  await page.close();
});

test('on a phone a row keeps its title', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(marks(page, 'r2')).toHaveCount(1);
  await shot(page, 'classwork-phone');
  // The tags lie over the end of the date, which must not show between them.
  await expect(page.locator('[data-stream-item-id="r2"] .cqd-marks')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const id of ['r1', 'r2', 'r5', 'r6']) {
    const title = (await page.locator(`[data-stream-item-id="${id}"] .Vu2fZd`).first().boundingBox())!;
    expect(title.width, id).toBeGreaterThan(60);
  }
  // A closed row has one line: the button is an icon there, with its full name.
  const button = page.locator('[data-stream-item-id="r9"] .cqd-download-all-btn');
  await expect(button).toBeVisible({ timeout: 20_000 });
  expect((await button.boundingBox())!.width).toBeLessThanOrEqual(56);
  await expect(button).toHaveAttribute('aria-label', /Download post/);
  // The real page: a title that Google cuts, in a column that does not shrink by itself.
  const long = page.locator('[data-stream-item-id="r11"]');
  await expect(long.locator('.cqd-download-all-btn')).toBeVisible();
  const [icon, tagBox, menu] = await Promise.all(['.cqd-download-all-btn', '.cqd-marks', '[aria-haspopup]'].map(async (part) => (await long.locator(part).boundingBox())!));
  expect(tagBox!.x + tagBox!.width).toBeLessThanOrEqual(icon!.x + 1);
  expect(icon!.x + icon!.width).toBeLessThanOrEqual(menu!.x + 1);
  expect(menu!.x + menu!.width).toBeLessThanOrEqual(390);
  // The tag follows the date, and the three dots stay in the row.
  await expect(page.locator('[data-stream-item-id="r2"] .under-title .cqd-mark')).toHaveCount(1);
  const dots = (await page.locator('[data-stream-item-id="r9"] [aria-haspopup]').boundingBox())!;
  expect(dots.x + dots.width).toBeLessThanOrEqual(390);
  await shot(page, 'classwork-phone');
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
    if (el.offsetWidth < 2 || el.closest('[aria-hidden="true"]') || (el.parentElement?.offsetWidth ?? 2) < 2 || getComputedStyle(el).opacity === '0' || el.closest('style, script, .cqd-btn') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue!.trim())) continue;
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

test('a photo opens large under a finger that holds, and the next touch closes it', async () => {
  const page = await open(STREAM_URL, stream());
  const photo = (await page.locator('[data-stream-item-id="s1"] img').boundingBox())!;
  const session = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd') => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [{ x: photo.x + 20, y: photo.y + 20 }] : [] });
  const card = page.locator('.cqd-photo.cqd-open');
  await touch('touchStart');
  await touch('touchEnd');
  await page.waitForTimeout(600);
  await expect(card).toHaveCount(0);
  await touch('touchStart');
  await expect(card).toBeVisible();
  await touch('touchEnd');
  await page.waitForTimeout(300);
  await expect(card).toBeVisible();
  await touch('touchStart');
  await touch('touchEnd');
  await expect(card).toHaveCount(0);
  await page.close();
});

for (const dir of ['ltr', 'rtl']) {
  test(`one button under "Upcoming" collects every file of the class (${dir})`, async () => {
    const page = await open(STREAM_URL, stream(dir), { copyrightReminderAcknowledged: true });
    const button = page.locator('#cqd-page-download');
    await expect(button).toContainText('Download all');
    const [card, box] = [(await page.locator('#upcoming').boundingBox())!, (await page.locator('#cqd-page-download-box').boundingBox())!];
    expect(box.y).toBeGreaterThanOrEqual(card.y + card.height);
    expect(Math.abs(box.width - card.width)).toBeLessThan(2);
    await shot(page, `stream-${dir}`);
    // A script on the page can not start it.
    await page.evaluate(() => document.getElementById('cqd-page-download')!.click());
    await expect(button).toHaveAttribute('data-state', 'idle');
    await button.click();
    // The panel takes the place of the button, as wide as it, and the posts do not move.
    const panel = page.locator('.cqd-run-panel');
    const postsAt = (await page.locator('[data-stream-item-id="s1"]').boundingBox())!;
    await expect(panel).toHaveAttribute('data-place', 'column');
    await expect(page.locator('#cqd-page-download-box')).toBeHidden();
    const loader = (await panel.boundingBox())!;
    expect([Math.round(loader.x), Math.round(loader.width)]).toEqual([Math.round(box.x), Math.round(box.width)]);
    // Stream: alpha, beta, gamma, and delta that loads on scroll. Classwork: kappa, lambda, and alpha again.
    await expect(panel.locator('.cqd-run-panel-count')).toContainText('/ 6', { timeout: 20_000 });
    await expect(page.locator('iframe[data-cqd-injected]')).toHaveCount(0);
    await panel.locator('.cqd-run-panel-fold').click();
    await expect(panel.locator('li').first()).toBeVisible();
    expect((await page.locator('[data-stream-item-id="s1"]').boundingBox())!.y).toBe(postsAt.y);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#cqd-page-download-box')).toBeVisible();
    await expect(button).toHaveAttribute('data-state', 'cancelled');
    await page.close();
  });
}

test('on a phone the button stands above the posts', async () => {
  const page = await open(STREAM_URL, doc(`<main role="main"><section id="posts">${post('s1', ['alpha'])}</section></main>`));
  await page.setViewportSize({ width: 390, height: 800 });
  const button = page.locator('#cqd-page-download');
  await expect(button).toBeVisible();
  expect((await button.boundingBox())!.y).toBeLessThan((await page.locator('[data-stream-item-id="s1"]').boundingBox())!.y);
  await page.close();
});

test('the class name stays white on its picture in the dark theme', async () => {
  const page = await open(STREAM_URL, doc('<main><h1 class="name">Biology</h1></main>'), { classroomTheme: 'dark' });
  await page.addStyleTag({ content: '.name { color: var(--gm3-sys-color-surface,#fff); }' });
  await expect(page.locator('.name')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.close();
});

test('the settings in a tab and in the popup hold the theme choice', async () => {
  const page = await open(CLASSWORK_URL, CLASSWORK);
  const id = new URL(context.serviceWorkers()[0]!.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${id}/popup.html#settings`);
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
  await popup.getByRole('button', { name: 'Extension Settings' }).click();
  await expect(popup.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await popup.getByRole('radio', { name: 'Light' }).check();
  await expect(page.locator('html')).not.toHaveAttribute('data-cqd-theme', 'dark');
  await popup.getByRole('radio', { name: 'Light' }).scrollIntoViewIfNeeded();
  await popup.waitForTimeout(400);
  await shot(popup, 'popup');
  await Promise.all([page.close(), options.close(), popup.close()]);
});

test('"Download all" beside the topic filter saves Classwork, and fits a phone', async () => {
  // The boxes of the real page: a row, a box with a fixed width, and two boxes around the list box.
  const filter = '<div style="display:flex;justify-content:space-between;flex-wrap:wrap"><div style="display:flex;width:335px;max-width:100%"><div style="display:flex;flex:1"><div style="display:flex;flex:1"><div id="filter" role="combobox" aria-haspopup="listbox" tabindex="0" style="display:flex;align-items:center;width:100%;height:56px;box-sizing:border-box;border:1px solid #777"><span hidden>Topic filter</span><span>All topics</span></div></div></div></div><button>Collapse all</button></div>';
  const page = await open(CLASSWORK_URL, CLASSWORK.replace(/(<main[^>]*>)/, `$1${filter}`), { copyrightReminderAcknowledged: true });
  const button = page.locator('#cqd-work-download');
  await expect(button).toContainText('Download all');
  const place = async (): Promise<[filter: number, button: number, end: number, middles: number]> => {
    const [box, own] = [(await page.locator('#filter').boundingBox())!, (await button.boundingBox())!];
    return [box.x + box.width, own.x, own.x + own.width, Math.abs(box.y + box.height / 2 - own.y - own.height / 2)];
  };
  let [filterEnd, start, end, offset] = await place();
  expect(start).toBeGreaterThanOrEqual(filterEnd);
  expect(offset).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 800 });
  [filterEnd, start, end, offset] = await place();
  expect(start).toBeGreaterThanOrEqual(filterEnd);
  expect(end).toBeLessThanOrEqual(390);
  expect(offset).toBeLessThan(2);
  expect(Math.round((await button.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  await shot(page, 'classwork-filter-phone');
  await page.setViewportSize({ width: 1200, height: 900 });
  await button.click();
  // Classwork only: kappa, lambda and alpha. The Stream has three more.
  await expect(button).toContainText('/ 3', { timeout: 20_000 });
  await expect(page.locator('.cqd-run-panel-title')).toHaveText('Biology Spring');
  await button.click();
  await expect(button).toHaveAttribute('data-state', 'cancelled');
  await page.close();
});

test('the settings take buttons away, and bring another language, at once', async () => {
  const page = await open(STREAM_URL, stream(), { copyrightReminderAcknowledged: true });
  const store = (values: object) => context.serviceWorkers()[0]!.evaluate((next) => chrome.storage.local.set(next), values);
  const file = page.locator('.cqd-download-btn').first();
  const whole = page.locator('.cqd-download-all-btn:not([data-cqd-covers])').first();
  await expect(file).toBeVisible();
  await expect(whole).toBeVisible();
  await store({ fileButtonsEnabled: false });
  await expect(file).toBeHidden();
  await expect(whole).toBeVisible();
  // "Download all" of the post still works without the small buttons.
  await whole.click();
  await expect(whole).not.toHaveAttribute('data-state', 'idle');
  await store({ fileButtonsEnabled: true, downloadAllEnabled: false });
  await expect(file).toBeVisible();
  await expect(whole).toBeHidden();
  await expect(page.locator('#cqd-page-download')).toHaveCount(0);
  await store({ downloadAllEnabled: true, language: 'de' });
  await expect(page.locator('#cqd-page-download')).toContainText('Alle');
  await expect(file).toContainText('Herunterladen');
  await store({ language: '' });
  await expect(file).toContainText('Download');
  await page.close();
});

test('the arrow beside "Download all" opens the list of files, and only the chosen ones are saved', async () => {
  const page = await open(STREAM_URL, stream(), { copyrightReminderAcknowledged: true });
  await page.getByRole('button', { name: 'Choose files' }).click();
  const picker = page.locator('.cqd-picker-box');
  const go = picker.locator('.cqd-picker-go');
  await expect(go).toBeEnabled({ timeout: 20_000 });
  const files = picker.locator('.cqd-picker-file');
  const total = await files.count();
  expect(total).toBeGreaterThan(2);
  await files.first().locator('input').uncheck();
  await expect(picker.locator('.cqd-picker-count')).toContainText(`${total - 1} of ${total} files`);
  await shot(page, 'picker');
  await go.click();
  await expect(page.locator('.cqd-run-panel li')).toHaveCount(total - 1);
  await page.locator('.cqd-run-panel').getByRole('button', { name: 'Cancel' }).click();
  await page.close();
});

test('the popup speaks the language of Classroom, and turns for a right-to-left one', async () => {
  const worker = context.serviceWorkers()[0]!;
  const speak = (lang: string) => worker.evaluate((tag) => chrome.storage.local.set({ cqd_language_state: { mode: 'auto', detectedLang: tag, cachedPageLang: tag } }), lang);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 600 });
  for (const [lang, dir] of [['ar', 'rtl'], ['de', 'ltr'], ['en', 'ltr']] as const) {
    await speak(lang);
    await popup.goto(worker.url().replace(/background\.js$/, 'popup.html'));
    await expect(popup.locator('html')).toHaveAttribute('lang', lang);
    await expect(popup.locator('html')).toHaveAttribute('dir', dir);
    await expect(popup.locator('.cqd-fold h2')).toHaveText({ ar: 'السجلّ', de: 'Verlauf', en: 'History' }[lang]);
    expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await shot(popup, `popup-${lang}`);
  }
  await popup.close();
});

/**
 * The patterns that stayed light on the real pages (2027-01, /u/0/ai and the
 * sidebar): a component variable on a card, and plain pastel colors in a class
 * rule, with the letter color in another rule. Names as Google wrote them.
 */
const REAL_COLORS: Array<[string, string, string]> = [
  ['ee1HBc', '#e7f2ff', '#1157ce'], ['Ag4wUb', '#d0e4ff', '#04409f'], ['g2MItd', '#ffdcc3', '#9a4600'], ['WFUiUb', '#beefbb', '#006c35'],
  ['cTeal', '#acedff', '#00677b'], ['cPink', '#ffd8ef', '#97006b'], ['cPurple', '#eedcfe', '#682aa5'], ['cGray', '#e3e3e3', '#1b1b1c'],
];
const REAL_CARDS = ['#fff', '#e7f2ff', '#f7ecfe', '#ddf8d8', '#ffecee', '#d8f6ff', '#fff2b4', '#ffede1'];
const REAL_STYLE = `<style>
.K4vxLd-WsjYwc{background:var(--gm3-card-filled-container-color,var(--gm3-sys-color-surface-container-highest,#dde3ea));border-radius:16px;padding:16px;flex:1 1 220px}
${REAL_CARDS.map((color, i) => `.card${i}{--gm3-card-filled-container-color:${color}}`).join('')}
.xrWcme{align-items:center;background-color:rgb(231,242,255);border-radius:50%;display:flex;justify-content:center;height:3.5rem;width:3.5rem}
${REAL_COLORS.map(([name, circle, letter]) => `body .${name} .uUMf4c{background-color:${circle}}body .${name} .FeltXd{color:${letter};fill:${letter}}`).join('')}
.uUMf4c{flex:none;display:flex;align-items:center;justify-content:center;border-radius:50%;width:24px;height:24px;font-size:13px}
.h{color:var(--gm3-sys-color-on-surface,#1f1f1f);font-size:16px;margin:0 0 4px}.p{color:var(--gm3-sys-color-on-surface-variant,#444746);font-size:13px;margin:0 0 8px}
.a{color:var(--gm3-sys-color-primary,#0b57d0);font-size:14px;font-weight:500}
.wrap{display:flex;flex-wrap:wrap;gap:16px;padding:16px}nav.side{flex:0 0 200px}.item{display:flex;gap:12px;align-items:center;height:40px;color:var(--gm3-sys-color-on-surface,#1f1f1f)}
</style>`;
const realPage = (dir = 'ltr'): string => {
  const ar = dir === 'rtl';
  const [name, title, body, more] = ar ? ['الأحياء', 'ملخص الصف', 'اقرأ التعليمات قبل الغد.', 'فتح'] : ['Biology', 'Class summary', 'Read the instructions before tomorrow.', 'Open'];
  const circle = (theme: string, size: number, letter: string): string => `<div class="${theme}" style="display:contents"><div class="uUMf4c FeltXd" style="width:${size}px;height:${size}px">${letter}</div></div>`;
  return doc(`${REAL_STYLE}<main role="main" class="wrap">
<nav class="side">${REAL_COLORS.map(([theme], i) => `<div class="item">${circle(theme, 24, name[0]!)}<span>${name} ${i + 1}</span></div>`).join('')}</nav>
<section style="flex:1 1 280px;display:flex;flex-direction:column;gap:12px">
<div class="wrap" style="padding:0">${REAL_CARDS.map((_, i) => `<div class="K4vxLd-WsjYwc card${i}"><h2 class="h">${title} ${i + 1}</h2><p class="p">${body}</p><span class="a">${more}</span></div>`).join('')}</div>
${REAL_COLORS.slice(0, 3).map(([theme], i) => `<div class="item">${circle(theme, i ? 36 : 40, '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M5 3h14v18H5zM8 8h8v2H8zm0 4h8v2H8z" fill-rule="evenodd"/></svg>')}<span>${title} ${i + 1}</span></div>`).join('')}
<img alt="" src="${PHOTO}" width="96" height="96">
<div class="item"><div class="xrWcme"><i style="font-style:normal;color:var(--gm3-sys-color-on-surface,#1f1f1f)">?</i></div><span>${more}</span></div>
</section></main>`, dir);
};

/** Every color, and what the page holds. */
const snapshot = (page: Page) => page.evaluate(() => {
  const all = [...document.querySelectorAll('main, main *')];
  return {
    elements: all.length,
    text: document.querySelector('main')!.textContent,
    pictures: document.querySelectorAll('main img, main svg').length,
    colors: all.map((el) => { const style = getComputedStyle(el); return `${style.color}|${style.backgroundColor}|${style.fill}`; }),
    card: (document.querySelector('.card1') as HTMLElement).style.cssText,
    rules: [...document.styleSheets].filter((sheet) => !(sheet.ownerNode as Element).id.startsWith('cqd-') && !(sheet.ownerNode as Element).hasAttribute('data-cqd-injected')).map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join('')).join(''),
  };
});

test('dark turns the real pastel patterns dark, keeps all content, and gives every color back', async () => {
  const page = await open('https://classroom.google.com/u/0/ai', realPage());
  await shot(page, 'real-light');
  const before = await snapshot(page);
  const set = (classroomTheme: string) => context.serviceWorkers()[0]!.evaluate((value) => chrome.storage.local.set({ classroomTheme: value }), classroomTheme);
  await set('dark');
  await expect(page.locator('html')).toHaveAttribute('data-cqd-theme', 'dark');
  await shot(page, 'real-dark');
  expect(await weakText(page)).toEqual([]);
  const dark = await snapshot(page);
  expect([dark.elements, dark.text, dark.pictures]).toEqual([before.elements, before.text, before.pictures]);
  const boxes = await page.locator('nav .uUMf4c, .K4vxLd-WsjYwc, .xrWcme').evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  // Every box is dark, and each class and card color still differs from the others.
  for (const box of boxes) expect(Math.max(...box.match(/\d+/g)!.map(Number)), box).toBeLessThan(140);
  expect(new Set(boxes.slice(0, 8)).size).toBe(8);
  expect(new Set(boxes.slice(8, 16)).size).toBe(8);
  await set('light');
  await expect(page.locator('html')).not.toHaveAttribute('data-cqd-theme', 'dark');
  expect(await snapshot(page)).toEqual(before);
  for (const [width, dir, name] of [[390, 'ltr', 'phone'], [1200, 'rtl', 'arabic'], [390, 'rtl', 'arabic-phone']] as const) {
    const other = await open('https://classroom.google.com/u/0/ai', realPage(dir), { classroomTheme: 'dark' });
    await other.setViewportSize({ width, height: 900 });
    await expect(other.locator('html')).toHaveAttribute('data-cqd-theme', 'dark');
    await shot(other, `real-dark-${name}`);
    expect(await weakText(other), name).toEqual([]);
    await other.evaluate(() => { document.documentElement.removeAttribute('data-cqd-theme'); });
    await other.close();
  }
  await page.close();
});

test('the arrow of "Download all" has the color of the button on a dark page, as "Download" of the list does', async () => {
  const page = await open(STREAM_URL, stream(), { copyrightReminderAcknowledged: true, classroomTheme: 'dark' });
  const colors = (selector: string) => page.locator(selector).first().evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  await expect(page.locator('#cqd-page-download')).toHaveClass(/cqd-theme-dark/);
  const button = await colors('#cqd-page-download');
  expect(await colors('#cqd-page-download-box .cqd-picker-more')).toEqual(button);
  await shot(page, 'download-all-dark');
  await page.getByRole('button', { name: 'Choose files' }).click();
  await expect(page.locator('.cqd-picker-go')).toBeEnabled({ timeout: 20_000 });
  expect(await colors('.cqd-picker-go')).toEqual(button);
  await shot(page, 'download-all-dark-list');
  await page.close();
});

test('German: the button in the column cuts no word and no icon', async () => {
  const page = await open(STREAM_URL, stream(), { copyrightReminderAcknowledged: true, language: 'de' });
  const button = page.locator('#cqd-page-download');
  await expect(button).toContainText('Alle');
  const outside = () => button.evaluate((own) => {
    const box = own.getBoundingClientRect();
    return [...own.querySelectorAll<HTMLElement>('.cqd-download-all-icon, .cqd-download-all-main')]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => el.getBoundingClientRect().left < box.left + 1 || el.getBoundingClientRect().right > box.right - 1 || el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
  });
  await shot(page, 'download-all-de');
  await expect.poll(outside).toEqual([]);
  await expect(button.locator('.cqd-download-all-main')).toBeVisible();
  await page.evaluate(() => { document.querySelector('aside')!.style.width = '150px'; });
  await page.reload();
  await expect(button).toContainText('Alle');
  await shot(page, 'download-all-de-narrow');
  await expect.poll(outside).toEqual([]);
  await expect(button.locator('.cqd-download-all-main')).toBeVisible();
  await page.close();
});

test('Arabic: file names in the list and in the panel stand on the side of the page', async () => {
  const page = await open(STREAM_URL, stream('rtl'), { copyrightReminderAcknowledged: true, language: 'ar' });
  await page.locator('#cqd-page-download-box .cqd-picker-more').click();
  const go = page.locator('.cqd-picker-go');
  await expect(go).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('.cqd-picker-file .cqd-picker-name').first()).toHaveCSS('text-align', 'right');
  await shot(page, 'arabic-list');
  await go.click();
  await page.locator('.cqd-run-panel-fold').click();
  await expect(page.locator('.cqd-run-panel-name').first()).toHaveCSS('text-align', 'right');
  await expect(page.locator('.cqd-run-panel-folder').first()).toHaveCSS('text-align', 'right');
  await shot(page, 'arabic-panel');
  await page.close();
});

// ── The To-do page (all classes) ───────────────────────────────────────────

const todoCopy = (tab: string, lang = 'en'): string =>
  /<body>([\s\S]*)<\/body>/.exec(readFileSync(path.resolve(__dirname, `../../extension/tests/fixtures/classroom/todo-${tab}-${lang}.html`), 'utf8'))![1]!;

/** The copies hold no stylesheet. This gives a row the shape of the real one: title and class, then the date. */
const TODO_STYLE = `<style>
  [role="listbox"], [role="tooltip"], [hidden] { display: none !important; }
  /* The borrowed stylesheet of another page hides this wrapper of the list. */
  .Z3qXvc { display: block !important; }
  ol { list-style: none; margin: 0; padding: 0; } li { border-bottom: 1px solid var(--gm3-sys-color-outline-variant, #c4c7c5); }
  p { margin: 0; font: 14px/20px Roboto, Arial, sans-serif; color: var(--gm3-sys-color-on-surface, #1f1f1f); }
  h2 { font-size: 18px; margin: 16px; color: var(--gm3-sys-color-on-surface, #1f1f1f); }
  .XQMoHb > a { display: block; padding: 10px 16px; text-decoration: none; color: inherit; }
  .XQMoHb > a > div { display: flex; align-items: center; gap: 16px; }
  .google-symbols { display: block; width: 36px; height: 36px; border-radius: 50%; background: #d0e4ff; font-size: 0 !important; overflow: hidden; }
  .XQMoHb { flex: 1; }
  .il4hc { flex: 1; min-width: 0; } [data-stream-item-id] { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  .y9bEQb { min-width: 0; } .y9bEQb p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  [data-stream-item-id] > div:last-child { text-align: end; font-size: 12px; } div.nQaZq { display: none; }
  @media (max-width: 600px) { [data-stream-item-id] > div:last-child > p.dnobx { display: none; } div.nQaZq { display: block; } }
</style>`;

const todoPage = (tab: string, lang = 'en'): string =>
  doc(`${TODO_STYLE}<main role="main" style="max-width:860px;margin:0 auto;background:var(--gm3-sys-color-surface,#fff)">${todoCopy(tab, lang)}</main>`, lang === 'ar' ? 'rtl' : 'ltr').replace('<html lang="en"', `<html lang="${lang}"`);

/** Rows of the two classes of the copy, with the ids of its first two posts. */
const TODO_CLASS = doc(`${ROW_SCRIPT}<main role="main"><ul style="list-style:none;padding:0;margin:0">
${row({ id: '700000000107', title: 'Example title 1', date: 'Posted Dec 2', files: ['kappa', 'lambda'] })}
${row({ id: '700000000108', title: 'Example title 2', date: 'Posted Dec 4' })}
</ul></main>`);

/** An own browser: the downloads of Chrome go to a folder, from a server that stands for Drive. */
async function withDownloads(
  classwork: string,
  run: (own: BrowserContext, saved: () => string[], downloads: string, frames: () => number) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), 'cqd-todo-'));
  const downloads = path.join(dir, 'downloads');
  mkdirSync(path.join(dir, 'profile/Default'), { recursive: true });
  mkdirSync(downloads);
  writeFileSync(path.join(dir, 'profile/Default/Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  // The download manager of Chrome is outside the routes of Playwright: it needs a real server.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=drive.usercontent.google.com', '-keyout', path.join(dir, 'key'), '-out', path.join(dir, 'crt')], { stdio: 'ignore' });
  const drive = createServer({ key: readFileSync(path.join(dir, 'key')), cert: readFileSync(path.join(dir, 'crt')) }, (request, response) => {
    const id = /LONG_(\w+)/.exec(request.url ?? '')?.[1] ?? 'none';
    // A file that the teacher locked: Drive answers with a page, not with the file.
    if (id === 'locked') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return response.end('<!doctype html><title>Google Drive</title><p>The owner hasn\'t given you permission to download this file.</p>');
    }
    // Drive sends another name than the title in Classroom.
    response.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="raw-${id}.pdf"` });
    response.end(`%PDF-1.4 ${id}`);
  });
  await new Promise<void>((resolve) => drive.listen(0, '127.0.0.1', resolve));
  const own = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'chromium',
    headless: process.env.E2E_HEADED !== '1',
    viewport: { width: 1200, height: 800 },
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--no-first-run', '--ignore-certificate-errors',
      `--host-resolver-rules=MAP drive.usercontent.google.com 127.0.0.1:${(drive.address() as AddressInfo).port}`],
  });
  try {
    await (await own.browser()!.newBrowserCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'default' });
    let readPages = 0;
    await own.route(/^https:\/\/(?!drive\.usercontent)/, (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      if (hostname !== 'classroom.google.com' || route.request().resourceType() !== 'document') return route.fulfill({ status: 204, body: '' });
      const isFrame = route.request().frame().parentFrame() !== null;
      if (isFrame) readPages += 1;
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: isFrame ? classwork : todoPage('not-turned-in') });
    });
    const saved = () => (readdirSync(downloads, { recursive: true }) as string[]).filter((name) => name.endsWith('.pdf')).sort();
    await run(own, saved, downloads, () => readPages);
  } finally {
    await own.close();
    drive.close();
  }
}

test('To-do: a click on a row saves the files of its post in the folder of its class', async () => {
  test.setTimeout(90_000);
  await withDownloads(TODO_CLASS, async (own, saved, downloads, readPages) => {
    const worker = own.serviceWorkers()[0] ?? (await own.waitForEvent('serviceworker'));
    const set = (values: Record<string, unknown>) => worker.evaluate((v) => chrome.storage.local.set(v), values);
    await set({ extensionEnabled: false, downloadFolder: 'School', namingTemplate: '{class}/{filename}', classroomTheme: 'light' });
    const page = await own.newPage();
    const url = 'https://classroom.google.com/u/0/a/not-turned-in/all';
    await page.goto(url);
    const rows = page.locator('ol > li');
    const heights = () => rows.evaluateAll((list) => list.map((li) => li.getBoundingClientRect().height));
    const before = await heights();
    expect(Math.min(...before)).toBeGreaterThan(40);
    await set({ extensionEnabled: true });
    const buttons = rows.locator('.cqd-download-all-btn');
    await expect(buttons).toHaveCount(2);
    expect(await heights()).toEqual(before);
    // The button lies over no text of the row.
    const words = (await rows.first().locator('[data-stream-item-id]').boundingBox())!;
    expect(words.x + words.width).toBeLessThanOrEqual((await buttons.first().boundingBox())!.x);
    await page.waitForTimeout(1500);
    expect(readPages(), 'no page is asked for before a click').toBe(0);

    await buttons.first().click();
    await expect.poll(saved, { timeout: 30_000 }).toEqual(['School/Class C/kappa.pdf', 'School/Class C/lambda.pdf']);
    expect(readFileSync(path.join(downloads, 'School/Class C/kappa.pdf'), 'utf8')).toBe('%PDF-1.4 kappa');
    await expect(buttons.first()).toHaveAttribute('data-state', 'success');
    expect(page.url(), 'the row did not open').toBe(url);
    expect(readPages()).toBe(1);

    // A post without files says so.
    await buttons.nth(1).click();
    await expect(buttons.nth(1)).toContainText('0 files', { timeout: 20_000 });
    await expect(buttons.nth(1)).toHaveAttribute('data-state', 'idle');
    await expect(buttons.nth(1)).not.toContainText('Try again');
    await expect(buttons.nth(1).locator('.cqd-download-all-sub')).toBeVisible();
    await shot(page, 'todo-no-files');
    await expect(buttons.nth(1)).not.toContainText('0 files', { timeout: 6000 });
    // The arrow stands in the middle of the button.
    const middle = (box: { x: number; width: number }) => box.x + box.width / 2;
    const arrow = (await buttons.nth(1).locator('.cqd-download-all-icon').boundingBox())!;
    expect(Math.abs(middle(arrow) - middle((await buttons.nth(1).boundingBox())!))).toBeLessThan(0.75);
    expect(saved()).toHaveLength(2);
    expect(await heights()).toEqual(before);

    // A phone: a target for a finger, at the end of the row, also right to left.
    await page.setViewportSize({ width: 390, height: 800 });
    for (const dir of ['ltr', 'rtl']) {
      await page.evaluate((value) => { document.documentElement.dir = value; }, dir);
      await expect(buttons.first()).toHaveAttribute('data-state', 'idle');
      const [button, item] = [(await buttons.first().boundingBox())!, (await rows.first().boundingBox())!];
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      const fromEnd = dir === 'ltr' ? item.x + item.width - (button.x + button.width) : button.x - item.x;
      expect(fromEnd).toBeGreaterThanOrEqual(0);
      expect(fromEnd).toBeLessThanOrEqual(12);
      // The text of the row leaves the button free, and the page gets no sideways scroll.
      const text = (await rows.first().locator('[data-stream-item-id]').boundingBox())!;
      if (dir === 'ltr') expect(text.x + text.width).toBeLessThanOrEqual(button.x);
      else expect(text.x).toBeGreaterThanOrEqual(button.x + button.width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });
});

/** 30 posts, ten on each page of the list, as "View more" gives them. */
const LONG_ID = (n: number): string => String(700000000200 + n);
const WITH_FILES: Record<number, string> = { 2: 'locked', 4: 'four', 14: 'fourteen', 24: 'late', 30: 'last' };
const pagedRows = (from: number, count: number): string => Array.from({ length: count }, (_, i) => {
  const n = from + i;
  return row({ id: LONG_ID(n), title: `Post ${n}`, date: 'Posted Dec 2', files: WITH_FILES[n] ? [WITH_FILES[n]!] : [] });
}).join('');
const PAGED_CLASS = doc(`${ROW_SCRIPT}<main role="main"><div style="width:800px"><ul id="list" style="list-style:none;padding:0;margin:0">
${pagedRows(1, 10)}</ul><button id="more" type="button">View more</button></div>
<template id="rest">${pagedRows(11, 20)}</template></main>
<script>
  document.getElementById('more').onclick = () => setTimeout(() => {
    const rest = document.getElementById('rest').content;
    document.getElementById('list').append(...[...rest.children].slice(0, 10));
    if (!rest.children.length) document.getElementById('more').remove();
  }, 700);
</script>`);

/** The To-do page with one row for each of these posts of the class. */
async function openTodo(own: BrowserContext, posts: number[]): Promise<Page> {
  const worker = own.serviceWorkers()[0] ?? (await own.waitForEvent('serviceworker'));
  const set = (values: Record<string, unknown>) => worker.evaluate((v) => chrome.storage.local.set(v), values);
  await set({ extensionEnabled: false, downloadFolder: 'School', namingTemplate: '{class}/{filename}', classroomTheme: 'light' });
  const page = await own.newPage();
  await page.goto('https://classroom.google.com/u/0/a/not-turned-in/all');
  await page.evaluate((ids) => {
    const [first, ...others] = document.querySelectorAll('ol > li');
    const list = first!.parentElement!;
    for (const other of others) other.remove();
    for (const id of ids) {
      const copy = first!.cloneNode(true) as Element;
      copy.querySelector('[data-stream-item-id]')!.setAttribute('data-stream-item-id', id);
      list.append(copy);
    }
    first!.remove();
  }, posts.map(LONG_ID));
  await set({ extensionEnabled: true });
  await expect(page.locator('ol > li .cqd-download-all-btn')).toHaveCount(posts.length);
  return page;
}

test('To-do: a post past the first page of Classwork is read, and reading stops there', async () => {
  test.setTimeout(150_000);
  await withDownloads(PAGED_CLASS, async (own, saved) => {
    const page = await openTodo(own, [4, 14, 24, 30]);
    const buttons = page.locator('ol > li .cqd-download-all-btn');
    for (const [i, name] of ['four', 'fourteen', 'late', 'last'].entries()) {
      await buttons.nth(i).click();
      await expect.poll(saved, { timeout: 30_000 }).toContain(`School/Class C/${name}.pdf`);
    }
    expect(saved()).toHaveLength(4);
  });
});

test('To-do: two posts are read at a time, and a waiting button can be cancelled', async () => {
  test.setTimeout(150_000);
  await withDownloads(PAGED_CLASS, async (own, saved) => {
    const page = await openTodo(own, [24, 30, 4, 14]);
    const buttons = page.locator('ol > li .cqd-download-all-btn');
    // The most hidden pages that stood at the same time.
    await page.evaluate(() => {
      const state = window as unknown as { most: number };
      state.most = 0;
      new MutationObserver(() => { state.most = Math.max(state.most, document.querySelectorAll('iframe').length); })
        .observe(document.body, { childList: true, subtree: true });
    });
    for (let i = 0; i < 4; i += 1) await buttons.nth(i).click();
    for (let i = 0; i < 4; i += 1) await expect(buttons.nth(i)).toHaveAttribute('data-state', 'loading');
    await expect(buttons.nth(3)).toHaveAttribute('aria-label', /Waiting/);
    await expect(buttons.nth(3)).toHaveAttribute('data-cqd-cancelable', 'true');
    await buttons.nth(3).hover();
    await shot(page, 'todo-waiting');
    await buttons.nth(3).click();
    await expect(buttons.nth(3)).toHaveAttribute('data-state', 'cancelled');
    await expect.poll(saved, { timeout: 60_000 }).toEqual(['School/Class C/four.pdf', 'School/Class C/last.pdf', 'School/Class C/late.pdf']);
    expect(await page.evaluate(() => (window as unknown as { most: number }).most)).toBe(2);
  });
});

test('To-do: a long title does not hide the tag', async () => {
  const page = await open('https://classroom.google.com/u/0/a/not-turned-in/all', todoPage('not-turned-in'));
  const first = page.locator('ol > li').first();
  await expect(first.locator('.cqd-download-all-btn')).toHaveCount(1);
  const height = (await first.boundingBox())!.height;
  await first.evaluate((li) => {
    const mark = li.querySelector('[data-stream-item-id]')!;
    mark.querySelector('p')!.firstChild!.textContent = 'A very long title of an assignment '.repeat(8);
    const date = new Date(Date.now() + 10 * 86_400_000).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
    mark.insertAdjacentHTML('beforeend', `<div><p class="dnobx">${date}</p><div class="nQaZq"><p>${date}</p></div></div>`);
  });
  const tag = first.locator('.cqd-mark');
  await expect(tag).toHaveCount(1);
  const isSeen = await tag.evaluate((el) => {
    const { x, width, height: h } = el.getBoundingClientRect();
    const block = el.closest('[data-stream-item-id]')!.getBoundingClientRect();
    let cut = false;
    for (let up = el.parentElement!; up && up.tagName !== 'LI'; up = up.parentElement!) {
      if (getComputedStyle(up).overflow === 'hidden' && x + width > up.getBoundingClientRect().right + 0.5) cut = true;
    }
    return !cut && width > 0 && h > 0 && x >= block.left && x + width <= block.right;
  });
  expect(isSeen).toBe(true);
  expect((await first.boundingBox())!.height).toBe(height);
  await shot(page, 'todo-long-title');
  // A phone keeps the tag beside the title, as before.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(first.locator('p .cqd-mark')).toHaveCount(1);
  await page.close();
});

test('To-do: a locked file says why on the button of its row', async () => {
  test.setTimeout(90_000);
  await withDownloads(PAGED_CLASS, async (own, saved) => {
    const page = await openTodo(own, [2, 1, 4]);
    const button = page.locator('ol > li .cqd-download-all-btn').first();
    const heights = () => page.locator('ol > li').evaluateAll((list) => list.map((li) => li.getBoundingClientRect().height));
    const before = await heights();
    await button.click();
    await expect(button.locator('.cqd-download-all-sub')).toContainText('teacher locked', { timeout: 40_000 });
    await expect(button.locator('.cqd-download-all-sub')).toBeVisible();
    await page.mouse.move(0, 0);
    await shot(page, 'todo-locked');
    expect(await heights()).toEqual(before);
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(button.locator('.cqd-download-all-sub')).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await shot(page, 'todo-locked-phone');
    expect(saved()).toEqual([]);
    // The note of a post without files, on a phone.
    const none = page.locator('ol > li .cqd-download-all-btn').nth(1);
    await none.click();
    await expect(none).toContainText('0 files', { timeout: 30_000 });
    await expect(none.locator('.cqd-download-all-sub')).toBeVisible();
    await shot(page, 'todo-no-files-phone');
  });
});
