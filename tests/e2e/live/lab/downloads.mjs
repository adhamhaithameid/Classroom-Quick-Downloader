// filepath: tests/e2e/live/lab/downloads.mjs
/**
 * DOWNLOADS: click like a user and check the real files.
 *
 *   node tests/e2e/live/lab/downloads.mjs <label> <browser> <role> <engine> <class index> [file,post,class,work]
 *
 * One file, one whole post, one whole class, or all student work of an
 * assignment (work). Exit code 1 when something did not download. A download counts only when the
 * browser finished it and it has bytes. The saved files are removed at the end:
 * they are course material, and the disk is small.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OUT, launch } from './browsers.mjs';
import { measure, setEngine } from './matrix.mjs';
import { locate } from './probe.mjs';

const [label, browser, role, engine, index = '0', scopes = 'file,post,class'] = process.argv.slice(2);
const target = JSON.parse(fs.readFileSync(path.join(OUT, `pages-${role}.json`), 'utf8'))[index];
const pageOf = (kind) => {
  const page = target.pages.find((p) => p.kind === kind && (kind !== 'work-board' || target.pages.some((s) => s.kind === 'work-student' && s.url.startsWith(p.url.split('/submissions')[0]))));
  if (!page) throw new Error(`class ${index} has no ${kind} page to test`);
  return `https://classroom.google.com${page.url}?hl=en`;
};
const SCOPES = {
  file: { page: 'stream', selector: '.cqd-download-btn', maxMs: 60_000 },
  post: { page: 'stream', selector: '.cqd-download-all-btn', maxMs: 150_000 },
  // Teacher only: every file that students handed in for one assignment.
  work: { page: 'work-board', selector: '.cqd-download-all-btn', maxMs: 90_000 },
  class: { page: 'classwork', selector: '.cqd-download-class-btn', maxMs: Number(process.env.LAB_CLASS_MS ?? 600_000) },
};
const MAX_BYTES = 700e6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** On a busy computer Classroom shows its posts late, and moves them: wait for a button that stays in place. */
async function settled(driver, selector) {
  let last = null;
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(1000)) {
    const button = await driver.evaluate(locate, { selector });
    if (button && last && button.x === last.x && button.y === last.y) return button;
    last = button;
  }
  return last;
}

/** What is really on the disk. The browser's own numbers are not proof. */
function inspect(file) {
  const data = fs.readFileSync(file);
  const head = data.subarray(0, 8).toString('latin1');
  const type = head.startsWith('%PDF') ? 'pdf' : head.startsWith('PK') ? 'zip/office' : /^\s*<(!doc|html)/i.test(data.subarray(0, 200).toString('latin1')) ? 'WEB PAGE' : 'other';
  const whole = type !== 'pdf' || data.subarray(-2048).includes('%%EOF');
  return { ext: path.extname(file), type, size: data.length, whole, hash: crypto.createHash('sha256').update(data).digest('hex').slice(0, 10) };
}

const driver = await launch(browser);
try {
  await setEngine(driver, engine);
  for (const scope of scopes.split(',')) {
    const { page, selector, maxMs } = SCOPES[scope];
    await measure(driver, pageOf(page), { minMs: 7000 });
    const button = await settled(driver, selector);
    const row = { engine, browser, role, scope, class: target.id, button: button && { text: button.text, count: button.count } };
    if (button) {
      const known = new Set((await driver.downloads()).map((d) => d.id));
      const started = Date.now();
      const states = [];
      await driver.click(button.x, button.y);
      let mine = [];
      for (;;) {
        await sleep(500);
        const now = await driver.evaluate(locate, { selector });
        // The copyright reminder of "Download all classroom": tick the box, then go on.
        for (const part of ['[data-cqd-ip-check]', '[data-cqd-ip-go]']) {
          const control = await driver.evaluate(locate, { selector: part });
          if (control) await driver.click(control.x, control.y);
        }
        const state = `${now?.state}|${now?.text.replace(/\s+/g, ' ')}`;
        if (states.at(-1) !== state) states.push(state);
        mine = (await driver.downloads()).filter((d) => !known.has(d.id));
        const busy = mine.some((d) => d.state === 'in_progress') || /loading|trying/.test(now?.state ?? '');
        const bytes = mine.reduce((n, d) => n + d.bytes, 0);
        if (bytes > MAX_BYTES) { row.stopped = 'size limit'; await driver.cancelDownloads(); break; }
        if (Date.now() - started > maxMs) { row.stopped = 'time limit'; await driver.cancelDownloads(); break; }
        if (!busy && Date.now() - started > 6000 && states.length > 1) break;
      }
      const ok = mine.filter((d) => d.state === 'complete' && d.bytes > 0);
      Object.assign(row, {
        ms: Date.now() - started, states: states.slice(0, 60), started: mine.length, complete: ok.length, bytes: ok.reduce((n, d) => n + d.bytes, 0),
        failed: mine.filter((d) => d.state !== 'complete').map((d) => d.error ?? d.state),
        files: ok.filter((d) => fs.existsSync(d.file)).map((d) => inspect(d.file)),
        repeated: ok.length - new Set(ok.map((d) => path.basename(d.file).replace(/ \(\d+\)(?=\.|$)/, ''))).size,
        logs: driver.takeLogs().filter((l) => /CQD|Engine/.test(l.text) && !/Registered/.test(l.text)).slice(-40),
      });
      for (const d of ok) if (d.file.startsWith(OUT)) fs.rmSync(d.file, { force: true });
    }
    fs.appendFileSync(path.join(OUT, `${label}-${browser}-${role}-downloads.jsonl`), JSON.stringify(row) + '\n');
    console.log(JSON.stringify({ ...row, logs: undefined }));
    if (!row.complete || row.failed.length || row.files.some((f) => !f.whole)) process.exitCode = 1;
  }
} finally {
  await driver.close();
  fs.rmSync(driver.downloadDir, { recursive: true, force: true });
}
