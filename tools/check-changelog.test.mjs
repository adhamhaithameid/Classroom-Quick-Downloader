import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { problems } from './check-changelog.mjs';

const entry = (head, fixed = '- Nothing in this version.') =>
  `## v${head}\n### Summary\nS.\n### Added\n- A.\n### Changed\n- C.\n### Fixed\n${fixed}\n`;

test('a complete entry and a dated part pass', () => {
  assert.deepEqual(problems(entry('1.2.0.1 (part of 1.2.0, 2026-01-01)') + entry('1.2.0')), []);
});

test('each broken rule is reported', () => {
  const found = (markdown) => problems(markdown).join('\n');
  assert.match(found('## v1.0.0\n### Summary\nS.\n### Added\n- A.\n'), /needs Added, Changed, Fixed/);
  assert.match(found(entry('1.0.0', '')), /Fixed is empty/);
  assert.match(found(entry('1.0.0', `- ${'x'.repeat(161)}`)), /too long/);
  assert.match(found(entry('1.0.0', '- a\n'.repeat(6))), /6 lines in one group/);
  assert.match(found(entry('1.0.0', '- Thanks \u{1F64C}')), /emoji/);
  assert.match(found(entry('1.0.0') + entry('1.0.1')), /out of order/);
  assert.match(found(entry('1.0.0.1') + entry('1.0.0')), /needs "\(part of X, date\)"/);
  assert.match(found(entry('1.0.0 (part of 1.0.5)')), /has parts but no entry/);
});

test('--from skips older versions', () => {
  assert.deepEqual(problems(`${entry('2.0.0')}## v1.0.0\n### Summary\nS.\n`, '2.0.0'), []);
});

test('the real changelog passes', () => {
  const file = new URL('../data/changelog/extension-changelog.manual.md', import.meta.url);
  assert.deepEqual(problems(readFileSync(file, 'utf8')), []);
});

test('the generator gives split entries one marker, a real date, and keeps the order', () => {
  // The generator writes into its working directory, so give it a copy.
  const root = mkdtempSync(join(tmpdir(), 'cqd-changelog-'));
  test.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ['data/changelog', 'CHANGELOG.md']) {
    cpSync(new URL(`../${path}`, import.meta.url), join(root, path), { recursive: true });
  }
  execFileSync('node', [new URL('sync-manual-changelog.mjs', import.meta.url).pathname], { cwd: root });
  const { entries } = JSON.parse(readFileSync(join(root, 'extension/entrypoints/utils/manual-changelog.generated.json'), 'utf8'));
  const part = entries.find((row) => row.version === '1.8.9.1');
  assert.match(part.summary, /^Part of 1\.8\.9\. Not a separate store release\. /);
  assert.equal(part.date, '2026-09-29T00:00:00.000Z');
  assert.match(entries.find((row) => row.version === '1.9.34').summary, /^Part of 1\.9\.35\./);
  assert.doesNotMatch(entries[0].summary, /Part of/);
  const versions = entries.map((row) => row.version);
  assert.deepEqual(versions, [...versions].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })));
});
