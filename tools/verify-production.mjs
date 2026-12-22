#!/usr/bin/env node
// Production smoke test for the CQD website — run any time, especially right
// after a deploy (see docs/archive/RELEASE_SEQUENCE_V160.md).
//
//   node tools/verify-production.mjs
//   BASE_URL=https://classroom-quick-downloader.adhamhaithameid.is-a.dev node tools/verify-production.mjs
//
// Exit 0 = all checks passed; exit 1 = one or more failures (printed below).

import { readFileSync } from 'node:fs';
import { checkLegacyRedirect } from './check-legacy-redirect.mjs';

const BASE = (process.env.BASE_URL ?? 'https://classroom-quick-downloader.adhamhaithameid.is-a.dev').replace(/\/+$/, '');
const CANONICAL_HOST = 'classroom-quick-downloader.adhamhaithameid.is-a.dev';

const failures = [];
const checks = [];

async function check(name, run) {
  try {
    const detail = await run();
    checks.push(`  ok  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    failures.push(`FAIL  ${name} — ${error.message}`);
  }
}

async function fetchOk(path, expect = 200) {
  const response = await fetch(`${BASE}${path}`, { redirect: 'follow' });
  if (response.status !== expect) {
    throw new Error(`HTTP ${response.status} (expected ${expect})`);
  }
  return response.text();
}

function expectContains(text, needle, label) {
  if (!text.includes(needle)) throw new Error(`${label} missing "${needle}"`);
}

// 1) SEO endpoints
await check('robots.txt serves + references sitemap', async () => {
  const body = await fetchOk('/robots.txt');
  expectContains(body, `Sitemap: ${BASE}/sitemap.xml`, 'robots');
  expectContains(body, 'GPTBot', 'AI crawler allows');
  // Answer-engine surfaces added in the 2026-12-04 AEO/GEO pass.
  expectContains(body, 'meta-webindexer', 'answer-engine crawler allows');
  expectContains(body, 'MistralAI-User', 'answer-engine crawler allows');
});
await check('sitemap.xml has 22+ canonical URLs, no legacy domain', async () => {
  const body = await fetchOk('/sitemap.xml');
  const urls = (body.match(/<loc>/g) ?? []).length;
  // Floor, not exact: new canonical pages must not break this check.
  if (urls < 22) throw new Error(`expected at least 22 URLs, got ${urls}`);
  if (body.includes('pages.dev')) throw new Error('legacy domain leaked into sitemap');
});
await check('llms.txt states source-available license + version + support', async () => {
  const body = await fetchOk('/llms.txt');
  expectContains(body, 'source-available', 'license wording');
  expectContains(body, 'PolyForm Noncommercial', 'license name');
  expectContains(body, 'adhamhaithameid@gmail.com', 'support contact');
  if (/open.?source/i.test(body)) throw new Error('false open-source claim present');
  expectContains(body, '/llms-full.txt', 'machine-readable links');
  expectContains(body, '/pricing.md', 'machine-readable links');
});
await check('llms-full.txt carries guides + full FAQ bank', async () => {
  const body = await fetchOk('/llms-full.txt');
  expectContains(body, '## FAQ — Full Question Bank', 'FAQ bank');
  expectContains(body, '/compare/classroom-quick-downloader-vs-classfetch', 'guide pages');
  expectContains(body, 'Updated: ', 'freshness dates');
});
await check('pricing.md states the single free tier', async () => {
  const body = await fetchOk('/pricing.md');
  expectContains(body, '$0', 'price');
  expectContains(body, 'No paid tier', 'tier statement');
  expectContains(body, 'Last verified:', 'verification date');
});
await check('indexnow key file serves', async () => {
  const body = await fetchOk('/indexnow-key.txt');
  if (body.trim().length < 16) throw new Error('key missing or too short');
});

// 2) Key pages: status, canonical host, accuracy markers.
// Bylines only exist on guide-template pages (SeoContentPage), not on the
// custom privacy/faq/changelog pages. Headings are sentence case since
// 1.9.23; the FAQ title wraps its last word in a span, so match the lead.
const pages = [
  ['/', 'Classroom Quick Downloader', false],
  ['/security', 'Requested permissions, line by line', true],
  ['/privacy', 'Browser permissions explained', false],
  ['/download-all-attachments-google-classroom', 'Maintained by', true],
  ['/install/chrome', 'Install CQD for Chrome', true],
  ['/faq', 'Frequently asked', false],
  ['/changelog', 'Changelog', false],
  ['/compare/classroom-quick-downloader-vs-classmate', 'Comparison at a glance', true],
];
for (const [path, marker, expectByline] of pages) {
  await check(`page ${path} serves with expected content`, async () => {
    const body = await fetchOk(path);
    expectContains(body, marker, 'content marker');
    expectContains(body, `https://${CANONICAL_HOST}`, 'canonical host');
    if (expectByline) {
      // Checked as two markers: the byline renders the name inside <strong>,
      // so a single literal "Maintained by Adham Haitham" never matches.
      expectContains(body, 'Maintained by', 'byline lead');
      expectContains(body, 'Adham Haitham', 'byline name');
    }
    if (/<meta name="robots" content="noindex/.test(body)) throw new Error('unexpected noindex');
  });
}

// 3) Structured data parses on the homepage + flagship + an install guide
for (const path of ['/', '/download-all-attachments-google-classroom', '/install/chrome']) {
  await check(`JSON-LD parses on ${path}`, async () => {
    const body = await fetchOk(path);
    const blocks = [...body.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    if (blocks.length === 0) throw new Error('no JSON-LD blocks');
    for (const block of blocks) JSON.parse(block[1]);
    if (path === '/' && !body.includes('"@type":"SoftwareApplication"')) throw new Error('SoftwareApplication missing');
    if (path !== '/' && !body.includes('"@type":"TechArticle"')) throw new Error('TechArticle missing');
    if (path === '/install/chrome' && !body.includes('"@type":"HowTo"')) throw new Error('HowTo missing');
  });
}

// 4) 404 + legacy host behavior
await check('unknown route returns 404', async () => {
  const response = await fetch(`${BASE}/definitely-not-a-page-${Date.now()}`);
  if (response.status !== 404) throw new Error(`HTTP ${response.status}`);
});
await check('legacy Pages host redirects to canonical', async () => {
  await checkLegacyRedirect();
});

// 5) Infrastructure (informational failures do not block the website verdicts above)
await check('worker /health reachable', async () => {
  const base = process.env.WORKER_BASE_URL ?? 'https://cqd-analytics.adhamhaithameid.workers.dev';
  // Browser UA + retries: the edge 502s datacenter ASNs on workers.dev for
  // bare clients, and CI runners are exactly that (bead q8o).
  const headers = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36 CQD-CI/1.0' };
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(`${base}/health`, { headers });
      if (response.status === 429) throw new Error('HTTP 429 error 1027 — free-plan daily cap consumed (see ORACLE_RECOVERY_RUNBOOK.md)');
      if (response.status === 200) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw lastError ?? new Error('worker /health unreachable');
});
// Oracle is severed from the live path (optional ORACLE_ENDPOINT mirror);
// scheduled monitors set SKIP_ORACLE_CHECK=1 so a dormant backend does not
// page anyone. Deploys keep the check by default.
if (process.env.SKIP_ORACLE_CHECK === '1') {
  checks.push('  skip  oracle /health reachable (SKIP_ORACLE_CHECK=1)');
} else {
  await check('oracle /health reachable', async () => {
    const base = process.env.ORACLE_BASE_URL ?? 'https://oracle.classroom-quick-downloader.com';
    const response = await fetch(`${base}/health`);
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  });
}

console.log(`Production smoke — ${BASE}`);
for (const line of checks) console.log(line);
if (failures.length > 0) {
  console.error('');
  for (const line of failures) console.error(line);
  console.error(`\n${failures.length} check(s) failed. If the failures are the worker/oracle infra checks only, the website itself is fine — see docs/ORACLE_RECOVERY_RUNBOOK.md.`);
  process.exit(1);
}
console.log('\nAll production checks passed.');
