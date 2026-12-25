// filepath: tests/e2e/live/lab/run.mjs
/**
 * RUN: every page of pages-<role>.json with every engine. One JSON line per
 * measurement goes to qa-artifacts/live/lab/<label>-<browser>-<role>.jsonl.
 * A second run continues where the first one stopped.
 *
 *   node tests/e2e/live/lab/run.mjs <label> <browser> <role> <engines> [kinds] [classes]
 *   node tests/e2e/live/lab/run.mjs before chrome student legacy,v2,v4,auto stream,classwork 0-9
 */
import fs from 'node:fs';
import path from 'node:path';
import { OUT, launch } from './browsers.mjs';
import { ENGINES, measure, score, setEngine } from './matrix.mjs';

const [label, browser, role, engines = Object.keys(ENGINES).join(), kinds = 'stream,classwork,assignment,material,post,work-board,work-student', span = '0-999'] = process.argv.slice(2);
const [from, to] = span.split('-').map(Number);
const classes = JSON.parse(fs.readFileSync(path.join(OUT, `pages-${role}.json`), 'utf8')).slice(from, to + 1);
const file = path.join(OUT, `${label}-${browser}-${role}.jsonl`);
const key = (r) => `${r.engine} ${r.url}`;
const done = new Set(fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.error).map(key) : []);

const driver = await launch(browser);
let count = 0;
let failedInARow = 0;
try {
  for (const engine of engines.split(',')) {
    await setEngine(driver, engine);
    for (const c of classes) {
      for (const page of c.pages.filter((p) => kinds.split(',').includes(p.kind))) {
        const row = { engine, browser, version: driver.version, role, archived: c.archived, kind: page.kind, url: page.url };
        if (done.has(key(row))) continue;
        try {
          const m = await measure(driver, `https://classroom.google.com${page.url}?hl=en`, { minMs: page.kind.startsWith('work') ? 9000 : 4000, maxMs: 25000, quietMs: 1500, openRows: page.kind === 'classwork' ? 3 : 0 });
          Object.assign(row, { score: score(m.snapshot), ...m });
          failedInARow = 0;
        } catch (error) {
          row.error = String(error.message).slice(0, 300);
          failedInARow += 1;
        }
        fs.appendFileSync(file, JSON.stringify(row) + '\n');
        count += 1;
        if (failedInARow === 3) throw new Error(`3 pages failed in a row: ${row.error}`);
      }
    }
    console.log(browser, engine, 'done', count);
  }
} finally {
  await driver.close();
}
