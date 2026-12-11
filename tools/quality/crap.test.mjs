import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  loadTypeScript,
  crapScore,
  analyseFunctions,
  attachCoverage,
  keyFunctions,
  compareToBaseline,
} from './crap.mjs';

const ts = loadTypeScript(process.cwd());

test('crapScore: full coverage gives the complexity', () => {
  assert.equal(crapScore(5, 1), 5);
});

test('crapScore: no coverage gives complexity squared plus complexity', () => {
  assert.equal(crapScore(5, 0), 30);
});

test('parseArgs reads flags and needs coverage and root', () => {
  const args = parseArgs(['--coverage', 'c.json', '--root', 'ext', '--threshold', '25', '--update', '--baseline', 'b.json']);
  assert.equal(args.coverage, 'c.json');
  assert.equal(args.root, 'ext');
  assert.equal(args.threshold, 25);
  assert.equal(args.update, true);
  assert.throws(() => parseArgs(['--root', 'x']), /required/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  assert.equal(parseArgs(['--', '--coverage', 'c', '--root', 'r']).root, 'r');
});

const SOURCE = `
export function simple() {
  return 1;
}
export function branchy(a: number, b?: string) {
  if (a > 1 && b) {
    return b ?? 'x';
  }
  for (const x of [1, 2]) {
    switch (x) {
      case 1: break;
      case 2: break;
    }
  }
  const inner = () => (a ? 1 : 2);
  try { inner(); } catch { return 0; }
  return a > 0 ? 1 : 2;
}
`;

test('analyseFunctions counts decision points and scores nested functions alone', () => {
  const fns = analyseFunctions(ts, 'sample.ts', SOURCE);
  const byName = Object.fromEntries(fns.map((f) => [f.name, f]));
  assert.equal(byName.simple.complexity, 1);
  // 1 + if + && + ?? + for-of + 2 cases + catch + ?: = 9 (the arrow's ?: is not counted here)
  assert.equal(byName.branchy.complexity, 9);
  assert.equal(byName.inner.complexity, 2);
});

test('analyseFunctions names an anonymous function after the named function around it', () => {
  const fns = analyseFunctions(ts, 'anon.tsx', `
function render() { return [1].map((x) => x + 1); }
[2].forEach(function () { return 0; });
`);
  assert.deepEqual(fns.map((f) => f.name), ['render', 'render>(anonymous)', '(anonymous)']);
});

test('attachCoverage gives each statement to the innermost function', () => {
  const fns = [
    { name: 'outer', startLine: 1, endLine: 10, complexity: 4 },
    { name: 'inner', startLine: 3, endLine: 5, complexity: 2 },
  ];
  const fileCoverage = {
    statementMap: {
      0: { start: { line: 2, column: 2 }, end: { line: 2, column: 10 } },
      1: { start: { line: 4, column: 4 }, end: { line: 4, column: 10 } },
      2: { start: { line: 8, column: 2 }, end: { line: 8, column: 10 } },
    },
    s: { 0: 1, 1: 0, 2: 0 },
  };
  attachCoverage(fns, fileCoverage);
  assert.equal(fns[0].statements, 2);
  assert.equal(fns[0].coverage, 0.5);
  assert.equal(fns[1].statements, 1);
  assert.equal(fns[1].coverage, 0);
  assert.equal(fns[1].crap, crapScore(2, 0));
});

test('attachCoverage treats a function with no statements as covered', () => {
  const fns = [{ name: 'empty', startLine: 1, endLine: 1, complexity: 1 }];
  attachCoverage(fns, { statementMap: {}, s: {} });
  assert.equal(fns[0].coverage, 1);
});

test('keyFunctions numbers functions that share a name', () => {
  const keyed = keyFunctions('a.ts', [{ name: 'f' }, { name: 'g' }, { name: 'f' }]);
  assert.deepEqual(keyed.map((f) => f.key), ['a.ts::f#1', 'a.ts::g#1', 'a.ts::f#2']);
});

test('compareToBaseline fails on new hot spots and on regressions only', () => {
  const functions = [
    { key: 'a', crap: 100 }, // in baseline, same score
    { key: 'b', crap: 200 }, // in baseline, much worse
    { key: 'c', crap: 40 }, // new hot spot
    { key: 'd', crap: 10 }, // under threshold
    { key: 'e', crap: 51 }, // in baseline, within 5% slack
  ];
  const baseline = { hotspots: { a: 100, b: 100, e: 50, gone: 90 } };
  const { hot, failures, fixed } = compareToBaseline(functions, baseline, 30);
  assert.equal(hot.length, 4);
  assert.deepEqual(failures.map((f) => f.key).sort(), ['b', 'c']);
  assert.deepEqual(fixed, ['gone']);
});

test('compareToBaseline without a baseline treats every hot spot as new', () => {
  const { failures } = compareToBaseline([{ key: 'x', crap: 31 }], null, 30);
  assert.equal(failures.length, 1);
});
