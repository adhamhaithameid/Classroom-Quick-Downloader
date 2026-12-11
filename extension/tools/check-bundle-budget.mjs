// filepath: extension/tools/check-bundle-budget.mjs
/**
 * check-bundle-budget.mjs — fail the build when the packed extension grows
 * past its budget, or when source files leak into it.
 *
 *   node tools/check-bundle-budget.mjs .output/chrome-mv3
 *
 * Budgets sit about 10% over the size when this check landed, so normal
 * work passes and a real regression (a new dependency, an unminified asset,
 * a publicDir mistake) fails. Raise a budget on purpose, in review.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

export const BUDGETS = {
  totalBytes: 3_300_000,
  contentScriptsGzipBytes: 650_000,
  largestFileBytes: 450_000,
};

const FORBIDDEN = [/\.tsx?$/, /\.map$/];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

export function measure(outDir) {
  const files = walk(outDir).map((full) => ({
    rel: path.relative(outDir, full).split(path.sep).join('/'),
    bytes: statSync(full).size,
    full,
  }));
  const contentScripts = files.filter((f) => /^content-scripts\/.*\.js$/.test(f.rel));
  return {
    totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    contentScriptsGzipBytes: contentScripts.reduce(
      (n, f) => n + gzipSync(readFileSync(f.full)).length,
      0,
    ),
    largest: files.reduce((a, b) => (b.bytes > a.bytes ? b : a), { rel: '', bytes: 0 }),
    forbidden: files.filter((f) => FORBIDDEN.some((re) => re.test(f.rel))).map((f) => f.rel),
  };
}

export function check(m, budgets = BUDGETS) {
  const problems = [];
  if (m.forbidden.length) {
    problems.push(`source files in the package: ${m.forbidden.slice(0, 5).join(', ')}`);
  }
  if (m.totalBytes > budgets.totalBytes) {
    problems.push(`total ${m.totalBytes} B is over the ${budgets.totalBytes} B budget`);
  }
  if (m.contentScriptsGzipBytes > budgets.contentScriptsGzipBytes) {
    problems.push(
      `content scripts ${m.contentScriptsGzipBytes} B gzip are over the ${budgets.contentScriptsGzipBytes} B budget`,
    );
  }
  if (m.largest.bytes > budgets.largestFileBytes) {
    problems.push(`${m.largest.rel} is ${m.largest.bytes} B, over the ${budgets.largestFileBytes} B per-file budget`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('usage: node tools/check-bundle-budget.mjs <wxt output dir>');
    process.exit(2);
  }
  const m = measure(outDir);
  console.log(
    `bundle: total ${m.totalBytes} B, content scripts ${m.contentScriptsGzipBytes} B gzip, largest ${m.largest.rel} ${m.largest.bytes} B`,
  );
  const problems = check(m);
  for (const p of problems) console.error(`over budget: ${p}`);
  process.exit(problems.length ? 1 : 0);
}
