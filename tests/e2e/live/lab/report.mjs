// filepath: tests/e2e/live/lab/report.mjs
/**
 * REPORT: one table per run file, then the functions that ran per engine.
 *
 *   node tests/e2e/live/lab/report.mjs <file.jsonl> [functions]
 */
import fs from 'node:fs';
import { addUp } from './matrix.mjs';

const [file, wantFunctions] = process.argv.slice(2);
const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const by = (list, f) => Object.entries(Object.groupBy(list, f));
const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
const of = (a, b) => (b ? `${a}/${b}` : '-');

console.log('| Engine | Page | Pages | File buttons | Double | Wrong place | Post button | Comments | Comment wrong/false | Edited | Edited false | Light/dark | Button after file (ms) | Errors |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [engine, list] of by(rows, (r) => r.engine)) {
  for (const [kind, all] of [...by(list, (r) => r.kind), ['all', list]]) {
    const good = all.filter((r) => r.score);
    const s = addUp(good.map((r) => r.score));
    const wait = good.map((r) => r.snapshot.ms).filter((m) => m.firstCard !== null && m.firstButton !== null).map((m) => Math.max(0, m.firstButton - m.firstCard));
    console.log(`| ${engine} | ${kind} | ${good.length} | ${of(s.found, s.cards)} | ${s.double} | ${s.extra} | ${of(s.multiRight, s.multi)} | ${of(s.commentsRight, s.comments)} | ${s.commentsWrong}/${s.commentsFalse} | ${of(s.editedRight, s.edited)} | ${s.editedFalse} | ${of(s.darkRight, s.dark)} | ${Math.round(median(wait) ?? -1)} | ${all.length - good.length} |`);
  }
}

if (wantFunctions) {
  for (const [engine, list] of by(rows.filter((r) => r.fired), (r) => r.engine)) {
    const calls = addUp(list.map((r) => r.fired));
    const perSource = {};
    for (const [key, n] of Object.entries(calls)) {
      const [, source, name] = key.split(' > ');
      (perSource[source] ??= []).push([name, Math.round(n / list.length)]);
    }
    console.log(`\n## ${engine}: ${Object.keys(calls).length} functions, calls per page\n`);
    for (const [source, fns] of Object.entries(perSource).sort((a, b) => b[1].reduce((x, f) => x + f[1], 0) - a[1].reduce((x, f) => x + f[1], 0))) {
      console.log(`- \`${source}\`: ${fns.sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ')}`);
    }
  }
}
