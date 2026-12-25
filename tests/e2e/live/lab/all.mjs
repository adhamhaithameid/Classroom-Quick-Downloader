// filepath: tests/e2e/live/lab/all.mjs
/**
 * ALL: the complete live test without a person: every class of both accounts,
 * in every browser, without a window. Exit code 0 only when all is right.
 *
 *   pnpm lab:build && node tests/e2e/live/lab/all.mjs [label] [browser,...]
 *
 * Needs signed-in test profiles once (accounts.mjs open). It takes about 45
 * minutes per browser. Two browsers run at the same time, because three are too
 * much for a computer with 8 GB of memory. A second run with the same label
 * continues where the first one stopped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BROWSERS, OUT } from './browsers.mjs';
import { ROLES, signedIn } from './accounts.mjs';
import { addUp } from './matrix.mjs';

const [label = new Date().toISOString().slice(0, 10).replaceAll('-', ''), names = BROWSERS.join()] = process.argv.slice(2);
const browsers = names.split(',');
const problems = [];

function step(script, ...args) {
  console.log('▶', script, args.join(' '));
  return new Promise((resolve) => {
    spawn(process.execPath, [path.join(import.meta.dirname, script), ...args], { stdio: ['ignore', 'inherit', 'inherit'] })
      .once('exit', (code) => { if (code) problems.push(`${script} ${args.join(' ')}: exit code ${code}`); resolve(code === 0); });
  });
}

/** Every number that must be complete, for one browser and one account. */
function judge(browser, role) {
  const file = path.join(OUT, `${label}-${browser}-${role}.jsonl`);
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.score);
  const all = addUp(rows.map((r) => r.score));
  // V4 draws no badges on the page of one post, by design.
  const lists = addUp(rows.filter((r) => ['stream', 'classwork'].includes(r.kind)).map((r) => r.score));
  const checks = {
    'files with a button': [all.found, all.cards], 'post buttons': [all.multiRight, all.multi], 'light or dark': [all.darkRight, all.dark],
    comments: [lists.commentsRight, lists.comments], edited: [lists.editedRight, lists.edited],
  };
  for (const [name, [right, total]] of Object.entries(checks)) {
    const good = right === total;
    console.log(`${good ? '✓' : '✗'} ${browser} ${role}: ${name} ${right} of ${total}`);
    if (!good) problems.push(`${browser} ${role}: ${name} ${right} of ${total}`);
  }
  if (all.double || all.extra || lists.editedFalse) problems.push(`${browser} ${role}: ${all.double} double buttons, ${all.extra} in a wrong place, ${lists.editedFalse} false edited flags`);
}

async function test(browser) {
  const found = await signedIn(browser);
  const missing = ROLES.filter((role) => !found.includes(role));
  if (missing.length) return void problems.push(`${browser}: ${missing.join(' and ')} not signed in, run accounts.mjs open ${browser}`);
  for (const role of ROLES) {
    await step('run.mjs', label, browser, role, 'auto');
    judge(browser, role);
  }
  const classes = JSON.parse(fs.readFileSync(path.join(OUT, 'pages-teacher.json'), 'utf8'));
  const withWork = classes.findIndex((c) => c.pages.some((p) => p.kind === 'work-student'));
  if (withWork >= 0) await step('downloads.mjs', label, browser, 'teacher', 'auto', String(withWork), 'work');
}

if (!(await step('selfcheck.mjs', browsers.find((b) => b !== 'firefox') ?? 'chrome'))) {
  console.error('The lab itself is broken, so its numbers would mean nothing.');
  process.exit(1);
}
for (const [user, role] of ROLES.entries()) {
  if (!fs.existsSync(path.join(OUT, `pages-${role}.json`))) await step('survey.mjs', browsers[0], String(user), role);
}
const waiting = [...browsers];
await Promise.all([1, 2].map(async () => { for (let b = waiting.shift(); b; b = waiting.shift()) await test(b); }));

console.log(problems.length ? `\nNOT GOOD\n${problems.join('\n')}` : '\nALL GOOD');
process.exitCode = problems.length ? 1 : 0;
