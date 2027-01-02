// The public backup lane, with made-up files.
//   node --test tools/backup-guard.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./backup-guard.mjs', import.meta.url));
const dump = (storage) => JSON.stringify({ ok: true, redacted: true, storage });
const SAFE = dump({ analytics_state: { totalDownloads: 7, downloadCountsByCountry: { eg: 7 } } });
const csv = (...days) => ['day,kind,key,ok,fail,people', ...days.map((d) => `${d},total,files,9,0,0`)].join('\n') + '\n';

function run(today, previous = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cqd-backup-'));
  for (const [dir, files] of [['latest', today], ['previous', previous]]) {
    for (const [name, text] of Object.entries(files)) {
      const path = join(root, dir, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
  }
  mkdirSync(join(root, 'latest'), { recursive: true });
  const result = spawnSync(
    process.execPath,
    [SCRIPT, join(root, 'latest'), join(root, 'previous'), join(root, 'monthly'), '2027-01'],
    { encoding: 'utf8' },
  );
  const read = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null);
  return { status: result.status, out: result.stdout + result.stderr, read };
}

for (const [key, storage] of [
  ['downloadCounts', { analytics_state: { downloadCounts: { 'made-up-id': { count: 1 } } } }],
  ['processedCountReports', { analytics_state: { processedCountReports: ['made-up-id-1'] } }],
  ['analytics_buffer', { analytics_buffer: [{ id: 'made-up-id' }] }],
  ['uninstallSubmissions', { analytics_uninstall: { uninstallSubmissions: [{ submissionId: 'made-up-id' }] } }],
  ['actor', { analytics_changelog: { changelogRevisions: [{ actor: '203.0.113.9 made-up-id' }] } }],
]) {
  test(`a dump with ${key} stops the job and is not kept`, () => {
    const { status, out, read } = run({ 'do-storage.json': dump(storage) });
    assert.equal(status, 1, out);
    assert.match(out, new RegExp(key));
    assert.doesNotMatch(read('latest/do-storage.json'), /made-up-id/);
    assert.doesNotMatch(read('monthly/2027-01/do-storage.json') ?? '', /made-up-id/);
  });
}

test('a safe dump passes and gets a copy of the month', () => {
  const { status, out, read } = run({ 'do-storage.json': SAFE, 'daily.csv': csv('2026-12-01') });
  assert.equal(status, 0, out);
  assert.equal(read('monthly/2027-01/do-storage.json'), SAFE);
  assert.equal(read('monthly/2027-01/daily.csv'), csv('2026-12-01'));
});

test('a bad day keeps the good copy of the day before', () => {
  const previous = { 'latest/do-storage.json': SAFE, 'latest/daily.csv': csv('2026-12-01', '2026-12-02') };
  for (const today of [{}, { 'daily.csv': csv(), 'do-storage.json': '{"skipped":"x"}' }]) {
    const { status, out, read } = run(today, previous);
    assert.equal(status, 0, out);
    assert.equal(read('latest/daily.csv'), previous['latest/daily.csv']);
    assert.equal(read('latest/do-storage.json'), SAFE);
  }
});

test('an old dump with install IDs is never carried forward', () => {
  const old = dump({ analytics_state: { downloadCounts: { 'made-up-id': 1 } } });
  const { status, out, read } = run({}, { 'latest/do-storage.json': old, 'monthly/2026-12/do-storage.json': old });
  assert.equal(status, 0, out);
  assert.doesNotMatch(read('latest/do-storage.json') ?? '', /made-up-id/);
  assert.equal(read('monthly/2026-12/do-storage.json'), null);
});
