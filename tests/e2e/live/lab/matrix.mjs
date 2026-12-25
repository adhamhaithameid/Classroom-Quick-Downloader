// filepath: tests/e2e/live/lab/matrix.mjs
/** Measure one page with one engine: snapshot, function calls and logs. */
import path from 'node:path';
import fs from 'node:fs';
import { buildDir } from './browsers.mjs';
import { locate, snapshotWhenQuiet } from './probe.mjs';

/** What the popup stores for each engine. null = nothing stored = Auto, the default. */
export const ENGINES = { legacy: 'legacy', shadow: 'shadow', v2: 'v2', v3: 'v3', v4: 'v4', auto: 'auto' };

export async function setEngine(driver, engine) {
  // cqdV4Adopted: without it the one-time V4 move would drop a stored 'v2' or 'v3'.
  await driver.storageSet({ cqdV2Mode: ENGINES[engine], cqdV4Adopted: true });
}

const regions = new Map();
/** Source file of a function, from the "// src/..." comments of the lab build. */
function regionsOf(file) {
  if (!regions.has(file)) {
    const text = fs.readFileSync(path.join(buildDir('chrome'), file), 'utf8');
    regions.set(file, [...text.matchAll(/^\s*\/\/ ((?:src|entrypoints)\/\S+)$/gm)].map((m) => [m.index, m[1]]));
  }
  return regions.get(file);
}

/** { "content-scripts/x.js > src/file.ts > functionName": calls } */
export function functionsThatRan(coverage) {
  const out = {};
  for (const script of coverage) {
    const file = new URL(script.url).pathname.slice(1);
    const marks = regionsOf(file);
    for (const fn of script.functions) {
      const { count, startOffset } = fn.ranges[0];
      if (!count || !fn.functionName) continue;
      const source = marks.findLast(([at]) => at <= startOffset)?.[1] ?? '?';
      const key = `${file} > ${source} > ${fn.functionName}`;
      out[key] = (out[key] ?? 0) + count;
    }
  }
  return out;
}

export async function measure(driver, url, { minMs = 5000, maxMs = 14000, quietMs = 1500, openRows = 0 } = {}) {
  driver.takeLogs();
  await driver.startCoverage?.();
  await driver.goto(url);
  let snapshot = await driver.evaluate(snapshotWhenQuiet, { minMs, maxMs, quietMs });
  // Classwork shows the files of a row only after a click on the row.
  for (let i = 0; i < openRows; i += 1) {
    const row = await driver.evaluate(locate, { selector: '[data-expandable-row-id] [role="button"][aria-expanded="false"]' });
    if (!row) break;
    await driver.click(row.x, row.y);
    snapshot = { ...(await driver.evaluate(snapshotWhenQuiet, { minMs: 0, maxMs: 1e9, quietMs })), ms: snapshot.ms };
  }
  const fired = driver.takeCoverage ? functionsThatRan(await driver.takeCoverage()) : null;
  const logs = driver.takeLogs().filter((l) => l.type === 'pageerror' ? /cqd|extension/i.test(l.text) : /\[?(CQD|Engine)/.test(l.text));
  return { snapshot, fired, logs };
}

/** Compare what the engine drew with what is on the page. */
export function score({ posts }) {
  const s = { cards: 0, found: 0, missed: 0, extra: 0, double: 0, comments: 0, commentsRight: 0, commentsWrong: 0, commentsFalse: 0, edited: 0, editedRight: 0, editedFalse: 0, multi: 0, multiRight: 0, dark: 0, darkRight: 0 };
  for (const p of posts) {
    const byFile = p.buttonFor.filter((ids) => ids.length === 1).flat();
    s.cards += p.cards.length;
    s.found += p.cards.filter((id) => byFile.includes(id)).length;
    s.double += byFile.length - new Set(byFile).size;
    s.extra += p.buttonFor.filter((ids) => !ids.some((id) => p.cards.includes(id) || p.textLinks.includes(id))).length;
    if (p.cards.length > 1) { s.multi += 1; s.multiRight += Number(p.postButtons.length === 1 && p.postButtons[0] === p.cards.length); }
    if (p.truth.comments) {
      s.comments += 1;
      if (p.drawn.comments === p.truth.comments) s.commentsRight += 1;
      else if (p.drawn.comments) s.commentsWrong += 1;
    } else if (p.drawn.comments) s.commentsFalse += 1;
    if (p.truth.edited) { s.edited += 1; s.editedRight += Number(p.drawn.edited); } else s.editedFalse += Number(p.drawn.edited);
    if (p.parts) { const isDark = p.surface < 128; s.dark += p.parts; s.darkRight += isDark ? p.darkParts : p.parts - p.darkParts; }
  }
  s.missed = s.cards - s.found;
  return s;
}
export const addUp = (list) => list.reduce((sum, s) => { for (const k in s) sum[k] = (sum[k] ?? 0) + s[k]; return sum; }, {});
