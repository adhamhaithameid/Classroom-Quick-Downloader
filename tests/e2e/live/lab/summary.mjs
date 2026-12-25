// filepath: tests/e2e/live/lab/summary.mjs
/**
 * SUMMARY: all runs of a label without class ids, post ids or logs, so the
 * result can be committed. The raw files in qa-artifacts/ can not.
 *
 *   node tests/e2e/live/lab/summary.mjs <out.json> <label> [label ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './browsers.mjs';
import { addUp } from './matrix.mjs';

const [out, ...labels] = process.argv.slice(2);
const read = (file) => fs.readFileSync(path.join(OUT, file), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const summary = { made: new Date().toISOString().slice(0, 10), pages: [], languages: [], downloads: [] };

for (const file of fs.readdirSync(OUT).filter((f) => f.endsWith('.jsonl') && labels.includes(f.split('-')[0]))) {
  const [label, browser, role] = file.replace('.jsonl', '').split('-');
  const rows = read(file);
  if (file.includes('-languages')) {
    for (const r of rows) summary.languages.push({ label, browser, language: r.asked, comments: [r.commentsRight, r.comments], edited: [r.editedRight, r.edited], falseFlags: r.falseFlags });
  } else if (file.includes('-downloads')) {
    for (const r of rows) summary.downloads.push({ label, browser, role, engine: r.engine, scope: r.scope, ms: r.ms, started: r.started, complete: r.complete, stopped: r.stopped, types: r.files?.map((f) => f.type) });
  } else {
    for (const [key, list] of Object.entries(Object.groupBy(rows, (r) => `${r.engine} ${r.kind}`))) {
      const [engine, kind] = key.split(' ');
      const good = list.filter((r) => r.score);
      summary.pages.push({ label, browser, version: good[0]?.version, role, engine, kind, pages: good.length, notLoaded: new Set(list.filter((r) => r.error).map((r) => r.url)).size, ...addUp(good.map((r) => r.score)) });
    }
  }
}
// One entry per line keeps a later diff readable.
fs.writeFileSync(out, `{\n  "made": "${summary.made}",\n${['pages', 'languages', 'downloads'].map((k) => `  "${k}": [\n${summary[k].map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ]`).join(',\n')}\n}\n`);
console.log(out, summary.pages.length, 'page groups,', summary.languages.length, 'languages,', summary.downloads.length, 'downloads');
