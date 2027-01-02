#!/usr/bin/env node
// Every version from --from upward needs Added, Changed and Fixed, in that order, each with a line.
// node tools/check-changelog.mjs [--from 1.9.36] [file]
import { readFileSync } from 'node:fs';
import { HEADING } from './changelog-format.mjs';

const PARTS = ['Added', 'Changed', 'Fixed'];
const MAX_LINES = 5; // in one part; a longer part needs "####" groups
const MAX_CHARS = 160;
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export function problems(markdown, from = '0') {
  const out = [];
  const versions = [];
  for (const block of `\n${markdown}`.split(/\n(?=## )/).slice(1)) {
    const [heading] = block.split('\n', 1);
    const [, version, parent, day] = heading.match(HEADING) ?? [];
    if (!version) {
      out.push(`bad heading: ${heading}`);
      continue;
    }
    // The popup, the website and the feed show the file order, so it must be newest first.
    if (versions.length && compare(versions.at(-1), version) <= 0) out.push(`${version}: out of order`);
    versions.push(version);
    if (compare(version, from) < 0) continue;
    if (version.split('.').length > 3 && !(parent && day)) out.push(`${version}: needs "(part of X, date)"`);
    if (/\p{Extended_Pictographic}/u.test(block)) out.push(`${version}: has an emoji`);
    const parts = block.split(/\n### /).slice(1).map((text) => [text.split('\n')[0].trim(), text]);
    const order = parts.map(([name]) => name).filter((name) => PARTS.includes(name));
    if (order.join() !== PARTS.join()) out.push(`${version}: needs ${PARTS.join(', ')}; has ${order.join(', ') || 'none'}`);
    for (const [name, text] of parts) {
      for (const line of text.split('\n').slice(1)) {
        if (line.length > MAX_CHARS + 2) out.push(`${version}: too long: ${line.slice(0, 50)}...`);
      }
      if (!PARTS.includes(name)) continue;
      if (!/^- .+$/m.test(text)) out.push(`${version}: ${name} is empty (write "- Nothing in this version.")`);
      for (const group of text.split(/\n#### /)) {
        const size = (group.match(/^- .+$/gm) ?? []).length;
        if (size > MAX_LINES) out.push(`${version}: ${name} has ${size} lines in one group, the limit is ${MAX_LINES}`);
      }
    }
  }
  for (const [, parent] of markdown.matchAll(/\(part of ([\d.]+)/g)) {
    if (!versions.includes(parent)) out.push(`${parent}: has parts but no entry`);
  }
  return out;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--from');
  const from = at < 0 ? '0' : args.splice(at, 2)[1];
  const found = problems(readFileSync(args[0] ?? 'data/changelog/extension-changelog.manual.md', 'utf8'), from);
  for (const line of found) console.error(line);
  if (found.length) process.exit(1);
  console.log('changelog ok');
}
