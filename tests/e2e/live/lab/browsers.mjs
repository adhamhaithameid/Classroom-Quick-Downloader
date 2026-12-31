// filepath: tests/e2e/live/lab/browsers.mjs
/**
 * LAB BROWSERS: one small driver interface for real Chrome, Brave and Firefox,
 * each on its own signed-in test profile (tests/e2e/.live-profile/lab-<name>,
 * gitignored) with the lab build of the extension (extension/wxt.lab.config.ts).
 *
 * Driver: goto, evaluate, click, screenshot, theme, storageSet, downloads,
 * coverage, takeLogs, close.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
// In the main checkout, also when the lab runs in a worktree: a removed worktree
// must not take the sign-in with it.
const MAIN = path.dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: REPO, encoding: 'utf8' }).trim());
export const PROFILES = path.join(MAIN, 'tests/e2e/.live-profile');
export const OUT = path.join(REPO, 'qa-artifacts/live/lab');

export const APPS = {
  chrome: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  brave: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  firefox: '/Applications/Firefox.app/Contents/MacOS/firefox',
};
export const BROWSERS = Object.keys(APPS);
// The lab must not add its page views and downloads to the real usage numbers.
const ANALYTICS_HOST = 'cqd-analytics.adhamhaithameid.workers.dev';
const FIREFOX_ADDON = 'classroom-quick-downloader@adhamhaitham.dev';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** LAB_BUILD picks another build, for example a copy from before a change. */
export function buildDir(browser) {
  const dir = path.join(REPO, 'extension/.output', `${process.env.LAB_BUILD ?? 'lab'}-${browser === 'firefox' ? 'firefox' : 'chrome'}`);
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) throw new Error(`no lab build at ${dir}: run \`pnpm lab:build\``);
  return dir;
}

export async function launch(browser, options = {}) {
  const { headless = process.env.E2E_HEADED !== '1', profile = `lab-${browser}`, proxy } = options;
  const profileDir = path.join(PROFILES, profile);
  const downloadDir = path.join(OUT, 'downloads', profile);
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  const start = browser === 'firefox' ? launchFirefox : launchChromium;
  return start({ browser, headless, profileDir, downloadDir, proxy });
}

// ── Chrome and Brave (Playwright) ──────────────────────────────────────────

async function launchChromium({ browser, headless, profileDir, downloadDir, proxy }) {
  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath: APPS[browser],
    headless,
    acceptDownloads: true,
    downloadsPath: downloadDir,
    viewport: { width: 1280, height: 900 },
    timeout: 60_000,
    ...(proxy ? { proxy: { server: proxy }, ignoreHTTPSErrors: true } : {}),
    // Real Chrome ignores --load-extension since version 137. The DevTools
    // command Extensions.loadUnpacked still works, and Brave accepts it too.
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--enable-unsafe-extension-debugging',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-crash-restore-bubble',
      `--host-resolver-rules=MAP ${ANALYTICS_HOST} 127.0.0.1`,
      ...(proxy ? ['--ignore-certificate-errors'] : []),
    ],
  });
  const root = await context.browser().newBrowserCDPSession();
  // Playwright gives each download a random name. LAB_REAL_NAMES=1 lets the browser
  // name and place it as for a user: in the Downloads folder of this computer.
  if (process.env.LAB_REAL_NAMES === '1') await root.send('Browser.setDownloadBehavior', { behavior: 'default' });
  // Load, remove, load: the profile can still run the cached background script of
  // the build before, also when the version is new. A fresh install never does.
  const load = () => root.send('Extensions.loadUnpacked', { path: buildDir(browser) });
  const old = await load();
  // Right after the load, Chrome may not know the extension yet: try again.
  for (let i = 0; i < 10; i += 1) {
    const removed = await root.send('Extensions.uninstall', { id: old.id }).then(() => true, () => sleep(300));
    if (removed) break;
  }
  const { id } = await load();
  // Chrome stops an idle worker, so storage and downloads go through the
  // options page of the extension, as in Firefox.
  const extensionPage = await context.newPage();
  await extensionPage.goto(`chrome-extension://${id}/options.html`);

  const page = await context.newPage();
  const logs = [];
  const keep = (from) => (m) => logs.push({ at: Date.now(), from, type: m.type(), text: m.text().slice(0, 600) });
  page.on('console', keep('page'));
  const isOurs = (w) => w.url().startsWith(`chrome-extension://${id}/`);
  context.serviceWorkers().filter(isOurs).forEach((w) => w.on('console', keep('worker')));
  context.on('serviceworker', (w) => isOurs(w) && w.on('console', keep('worker')));
  page.on('pageerror', (e) => logs.push({ at: Date.now(), from: 'page', type: 'pageerror', text: String(e).slice(0, 400) }));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');

  return {
    browser,
    version: context.browser().version(),
    goto: (url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }),
    evaluate: (fn, arg) => page.evaluate(fn, arg),
    click: (x, y) => page.mouse.click(x, y),
    hover: (x, y) => page.mouse.move(x, y, { steps: 4 }),
    screenshot: (file) => page.screenshot({ path: file }),
    theme: (scheme) => page.emulateMedia({ colorScheme: scheme }),
    resize: (width, height) => page.setViewportSize({ width, height }),
    inExtension: (fn, arg) => extensionPage.evaluate(fn, arg),
    storageSet: (values) => extensionPage.evaluate((v) => chrome.storage.local.set(v), values),
    downloads: () =>
      extensionPage.evaluate(async () =>
        (await chrome.downloads.search({ orderBy: ['-startTime'], limit: 200 })).map((d) => ({
          id: d.id, state: d.state, bytes: d.bytesReceived, mime: d.mime, error: d.error, file: d.filename, startTime: d.startTime,
        }))),
    cancelDownloads: () =>
      extensionPage.evaluate(async () => {
        for (const d of await chrome.downloads.search({ state: 'in_progress' })) await chrome.downloads.cancel(d.id);
      }),
    /** Exact call count of every extension function on the page since startCoverage. */
    startCoverage: () => cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false }),
    takeCoverage: async () => {
      const { result } = await cdp.send('Profiler.takePreciseCoverage');
      return result.filter((s) => s.url.startsWith(`chrome-extension://${id}/`));
    },
    takeLogs: () => logs.splice(0),
    downloadDir,
    close: () => context.close(),
  };
}

// ── Firefox (WebDriver BiDi, no extra dependency) ──────────────────────────

/**
 * The installed Firefox, not Playwright's patched build: only the installed one
 * accepts a Google sign-in, and it is the one that users have.
 */
async function launchFirefox({ headless, profileDir, downloadDir, proxy }) {
  if (proxy) throw new Error('the simulator dry run supports Chrome and Brave only');
  fs.writeFileSync(
    path.join(profileDir, 'user.js'),
    Object.entries({
      'browser.download.folderList': 2,
      'browser.download.dir': downloadDir,
      'browser.download.useDownloadDir': true,
      'browser.shell.checkDefaultBrowser': false,
      'network.dns.localDomains': ANALYTICS_HOST,
      'app.update.auto': false,
      'devtools.console.stdout.content': false,
    }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n',
  );
  const child = spawn(
    APPS.firefox,
    ['-no-remote', '-profile', profileDir, '--remote-debugging-port=0',
      ...(headless ? ['--headless', '--width=1280', '--height=900'] : [])],
    { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } },
  );
  // A stopped lab must not leave a Firefox behind that locks the profile.
  process.once('exit', () => child.kill());
  process.once('SIGTERM', () => process.exit(143));
  const endpoint = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`Firefox did not open BiDi: ${text.slice(-400)}`)), 40_000);
    child.stderr.on('data', (d) => {
      text += d;
      const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(text);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.on('exit', () => reject(new Error(`Firefox stopped: ${text.slice(-400)}`)));
  });
  const ws = new WebSocket(`${endpoint}/session`);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map();
  const logs = [];
  let nextId = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'log.entryAdded') {
      logs.push({ at: m.params.timestamp, from: 'page', type: m.params.level, text: String(m.params.text ?? '').slice(0, 600) });
      return;
    }
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.type === 'error') w.reject(new Error(`${m.error}: ${m.message}`)); else w.resolve(m.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const { capabilities } = await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });
  await send('webExtension.install', { extensionData: { type: 'path', path: buildDir('firefox') } });
  const { contexts } = await send('browsingContext.getTree', {});
  const context = contexts[0].context;
  await send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 900 } }).catch(() => undefined);

  const run = async (target, fn, arg) => {
    // The value travels as an argument, never as code.
    const r = await send('script.callFunction', {
      functionDeclaration: `async (json) => JSON.stringify(await (${fn})(json && JSON.parse(json))) ?? 'null'`,
      arguments: [arg === undefined ? { type: 'undefined' } : { type: 'string', value: JSON.stringify(arg) }],
      target: { context: target },
      awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value);
  };
  // The extension's own page gives access to its storage and downloads.
  let extensionTab;
  const inExtension = async (fn, arg) => {
    if (!extensionTab) {
      let uuid;
      for (let i = 0; i < 40 && !uuid; i += 1) {
        const prefs = fs.readFileSync(path.join(profileDir, 'prefs.js'), 'utf8');
        const m = /"extensions\.webextensions\.uuids", "(.*)"\);/.exec(prefs);
        uuid = m && JSON.parse(m[1].replaceAll('\\"', '"'))[FIREFOX_ADDON];
        if (!uuid) await sleep(500);
      }
      if (!uuid) throw new Error('the extension has no id in the Firefox profile');
      // BiDi may not open moz-extension pages itself, so the browser window does it.
      const chromeWindow = (await send('browsingContext.getTree', { 'moz:scope': 'chrome' })).contexts[0].context;
      const url = `moz-extension://${uuid}/options.html`;
      await run(chromeWindow, (u) => {
        const principal = Services.scriptSecurityManager.getSystemPrincipal();
        window.gBrowser.addTab(u, { triggeringPrincipal: principal, inBackground: true });
      }, url);
      let tab;
      for (let i = 0; i < 40 && !tab; i += 1) {
        await sleep(250);
        tab = (await send('browsingContext.getTree', {})).contexts.find((c) => c.url === url)?.context;
      }
      if (!tab) throw new Error('the extension page did not open in Firefox');
      extensionTab = tab;
    }
    return run(extensionTab, fn, arg);
  };

  return {
    browser: 'firefox',
    version: capabilities.browserVersion,
    goto: (url) => send('browsingContext.navigate', { context, url, wait: 'interactive' }),
    evaluate: (fn, arg) => run(context, fn, arg),
    click: (x, y) => send('input.performActions', {
      context,
      actions: [{ type: 'pointer', id: 'mouse', actions: [
        { type: 'pointerMove', x: Math.round(x), y: Math.round(y) },
        { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
      ] }],
    }),
    hover: (x, y) => send('input.performActions', {
      context,
      actions: [{ type: 'pointer', id: 'mouse', actions: [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }] }],
    }),
    screenshot: async (file) => {
      const { data } = await send('browsingContext.captureScreenshot', { context });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    theme: null, // set below when the browser supports it
    resize: null, // Firefox refuses it here: use Chrome or Brave for a narrow page
    inExtension,
    storageSet: (values) => inExtension((v) => browser.storage.local.set(v), values),
    downloads: () => inExtension(async () =>
      (await browser.downloads.search({ orderBy: ['-startTime'], limit: 200 })).map((d) => ({
        id: d.id, state: d.state, bytes: d.bytesReceived, mime: d.mime, error: d.error, file: d.filename, startTime: d.startTime,
      }))),
    cancelDownloads: () => inExtension(async () => {
      for (const d of await browser.downloads.search({ state: 'in_progress' })) await browser.downloads.cancel(d.id);
    }),
    startCoverage: null, // V8 only: the function list comes from Chrome and Brave
    takeCoverage: null,
    takeLogs: () => logs.splice(0),
    downloadDir,
    close: async () => {
      await send('browser.close').catch(() => undefined);
      await Promise.race([new Promise((r) => child.once('exit', r)), sleep(8000)]);
      if (child.exitCode === null) child.kill();
    },
  };
}
