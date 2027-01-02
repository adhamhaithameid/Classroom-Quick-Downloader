#!/usr/bin/env node
// Last check before the daily backup goes to the public branch.
//   node tools/backup-guard.mjs <latestDir> <previousDir> <monthlyDir> <YYYY-MM>
// <previousDir> holds the `latest/` and `monthly/` of the last backup.
// 1. A file with a private key is removed, and the script ends with 1.
// 2. A missing or smaller file does not replace the good one of the day before.
// 3. One copy for each month stays on the branch.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [latest, previous, monthly, month] = process.argv.slice(2);
if (!month) {
  console.error('usage: node tools/backup-guard.mjs <latestDir> <previousDir> <monthlyDir> <YYYY-MM>');
  process.exit(2);
}

// Install IDs, rows of single events or persons, and admin data.
const PRIVATE_KEYS = new Set([
  'downloadCounts', 'processedCountReports', 'recentCountReports',
  'analytics_buffer', 'analytics_pending_batches', 'analytics_processed_ids',
  'analytics_uninstall', 'analytics_website_telemetry', 'uninstallSubmissions',
  'buffer', 'pendingBatches', 'processedIds', 'errorRollup',
  'websiteTelemetryQueue', 'websiteTelemetryDeadLetter', 'websiteTelemetrySeenEventIds',
  'sessionId', 'actor', 'loginAttempts', 'ipAllowlist', 'dangerActionAuditLogs',
]);

const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
function privateKeys(value, found = new Set()) {
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (PRIVATE_KEYS.has(key)) found.add(key);
      privateKeys(inner, found);
    }
  }
  return found;
}
/** A dump that may be public and holds data. */
const goodDump = (text) => {
  const dump = json(text);
  return Boolean(dump?.redacted === true && dump.storage && privateKeys(dump).size === 0);
};
const days = (csv) => new Set((csv ?? '').trim().split('\n').slice(1).map((line) => line.split(',')[0])).size;

let refused = false;
mkdirSync(latest, { recursive: true });

const dumpPath = join(latest, 'do-storage.json');
const dump = read(dumpPath);
if (dump !== null && !goodDump(dump)) {
  const parsed = json(dump);
  // A note about a skipped or failed export is not a leak.
  const keys = [...privateKeys(parsed)];
  if (keys.length || parsed?.storage || parsed === null) {
    refused = true;
    console.log(`::error::do-storage.json is not safe for a public branch (${keys.join(', ') || 'not redacted'}). Dropped. Deploy the new worker.`);
  }
  writeFileSync(dumpPath, '{"skipped": "no safe export"}\n');
}

const keepPrevious = (name, isWorse) => {
  const before = read(join(previous, 'latest', name));
  if (before === null || !isWorse(read(join(latest, name)), before)) return;
  writeFileSync(join(latest, name), before);
  console.log(`::warning::${name}: kept the copy of the last good day.`);
};
keepPrevious('do-storage.json', (now, before) => !goodDump(now) && goodDump(before));
keepPrevious('daily.csv', (now, before) => days(now) < days(before));
keepPrevious('public-snapshot.json', (now, before) => json(now)?.ok !== true && json(before)?.ok === true);

// Monthly copies: carry the old ones, then write the one of this month.
rmSync(monthly, { recursive: true, force: true });
if (existsSync(join(previous, 'monthly'))) cpSync(join(previous, 'monthly'), monthly, { recursive: true });
mkdirSync(join(monthly, month), { recursive: true });
for (const name of ['daily.csv', 'do-storage.json']) {
  if (existsSync(join(latest, name))) cpSync(join(latest, name), join(monthly, month, name));
}
for (const folder of readdirSync(monthly)) {
  const path = join(monthly, folder, 'do-storage.json');
  if (existsSync(path) && !goodDump(read(path))) rmSync(path);
}

process.exit(refused ? 1 : 0);
