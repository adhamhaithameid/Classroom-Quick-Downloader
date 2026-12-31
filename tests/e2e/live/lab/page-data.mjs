// filepath: tests/e2e/live/lab/page-data.mjs
/**
 * PAGE DATA: what a class page gives us about its posts, without a click.
 *
 *   node tests/e2e/live/lab/page-data.mjs <browser> <account number> [class index]
 *
 * It answers: does the HTML hold the posts, can the page open in a frame of
 * the same site, and what does a closed row contain? It prints counts and the
 * shape of things, no names. Read-only.
 */
import { launch } from './browsers.mjs';

const [browser = 'chrome', user = '0', index = '0'] = process.argv.slice(2);
const driver = await launch(browser);
try {
  await driver.goto(`https://classroom.google.com/u/${user}/h?hl=en`);
  const classes = await driver.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 6000));
    return [...new Set([...document.querySelectorAll('a[href*="/c/"]')].map((a) => a.pathname.match(/\/c\/([^/]+)/)?.[1]).filter(Boolean))];
  });
  console.log(`classes: ${classes.length}`);
  const id = classes[Number(index)];
  await driver.goto(`https://classroom.google.com/u/${user}/w/${id}/t/all?hl=en`);
  console.log(JSON.stringify(await driver.evaluate(async ({ user, id }) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(7000);
    const count = (text, re) => (text.match(re) ?? []).length;
    const out = { rows: document.querySelectorAll('li[data-stream-item-id]').length, scripts: [] };
    for (const [name, url] of [['work', `/u/${user}/w/${id}/t/all`], ['stream', `/u/${user}/c/${id}`]]) {
      const response = await fetch(url);
      const html = await response.text();
      out[name] = {
        status: response.status, frame: response.headers.get('x-frame-options'), csp: (response.headers.get('content-security-policy') ?? '').match(/frame-ancestors[^;]*/)?.[0],
        bytes: html.length, initData: count(html, /AF_initDataCallback\(/g), driveIds: new Set(html.match(/drive\.google\.com\/(?:file\/d\/|open\?id\\u003d)[\w-]+/g)).size,
      };
    }
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-2000px;width:1200px;height:900px';
    frame.src = `/u/${user}/c/${id}`;
    document.body.append(frame);
    await wait(9000);
    try {
      const doc = frame.contentDocument;
      out.frame = { href: doc?.location.pathname.replace(id, 'ID'), posts: doc?.querySelectorAll('[data-stream-item-id]').length, links: doc?.querySelectorAll('a[href*="drive.google"],a[href*="docs.google"]').length };
    } catch (error) { out.frame = String(error); }
    frame.remove();
    return out;
  }, { user, id }), null, 1));
} finally {
  await driver.close();
}
