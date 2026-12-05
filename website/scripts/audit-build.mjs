#!/usr/bin/env node
// Build-output auditor for the CQD website (AEO/SEO/GEO round tooling).
// Run AFTER `pnpm build` from the website workspace:
//
//   node scripts/audit-build.mjs
//
// Checks:
//  1. Every JSON-LD block on every prerendered page parses; FAQPage carries
//     dateModified; HowTo carries a step array.
//  2. No dead internal links: every href/src="/..." target exists in build/.
//  3. Machine files exist (llms.txt, llms-full.txt, pricing.md, robots.txt,
//     sitemap.xml) with sane sizes; sitemap URL count; llms-full coverage.
// Exit 0 = clean; exit 1 = any failure.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD = resolve(fileURLToPath(new URL('../build/', import.meta.url)));

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

let failed = false;
function report(ok, message) {
  console.log(`${ok ? 'ok' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const files = walk(BUILD);
const htmlFiles = files.filter((f) => f.endsWith('.html'));

// 1. JSON-LD validation on every page.
let ldBlocks = 0;
const ldBad = [];
const typeCounts = {};
for (const f of htmlFiles) {
  const html = readFileSync(f, 'utf8');
  for (const m of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
    ldBlocks += 1;
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const t = item?.['@type'];
        if (!t) ldBad.push(`${f}: block without @type`);
        else typeCounts[t] = (typeCounts[t] ?? 0) + 1;
        if (t === 'FAQPage' && !item.dateModified) ldBad.push(`${f}: FAQPage missing dateModified`);
        if (t === 'HowTo' && !Array.isArray(item.step)) ldBad.push(`${f}: HowTo missing step array`);
      }
    } catch {
      ldBad.push(`${f}: JSON parse error`);
    }
  }
}
report(ldBad.length === 0, `json-ld: ${ldBlocks} blocks across ${htmlFiles.length} pages, ${ldBad.length} invalid`);
for (const line of ldBad.slice(0, 10)) console.log(`    ${line}`);
console.log(`    types: ${JSON.stringify(typeCounts)}`);

// 2. Internal dead-link check.
const missing = new Map();
const checked = new Set();
for (const f of files.filter((x) => /\.(html|txt|md|xml)$/.test(x))) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    const raw = m[1];
    if (raw.startsWith('//') || raw.startsWith('/_app')) continue;
    const path = raw.split('#')[0].split('?')[0];
    if (!path || checked.has(path)) continue;
    checked.add(path);
    const candidates = [join(BUILD, path), join(BUILD, path, 'index.html'), `${join(BUILD, path)}.html`];
    if (!candidates.some((c) => existsSync(c) && statSync(c).isFile())) {
      missing.set(path, f.replace(BUILD, ''));
    }
  }
}
report(missing.size === 0, `internal links: ${checked.size} paths checked, ${missing.size} dead`);
for (const [p, s] of [...missing.entries()].slice(0, 15)) console.log(`    ${p} (from ${s})`);

// 3. Machine files sanity.
const machine = { 'llms.txt': 0, 'llms-full.txt': 0, 'pricing.md': 0, 'robots.txt': 0, 'sitemap.xml': 0 };
for (const name of Object.keys(machine)) {
  const p = join(BUILD, name);
  report(existsSync(p), `machine file ${name} exists${existsSync(p) ? ` (${statSync(p).size}B)` : ''}`);
}
const sitemap = readFileSync(join(BUILD, 'sitemap.xml'), 'utf8');
const sitemapUrls = (sitemap.match(/<loc>/g) ?? []).length;
report(sitemapUrls >= 20, `sitemap URLs: ${sitemapUrls}`);
const llmsFull = readFileSync(join(BUILD, 'llms-full.txt'), 'utf8');
const llmsPages = (llmsFull.match(/^## /gm) ?? []).length;
report(llmsPages >= 15, `llms-full page sections: ${llmsPages}`);

process.exit(failed ? 1 : 0);
