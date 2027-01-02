import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { releaseNotes } from './release-notes.mjs';

test('takes only the text of the asked version', () => {
  const files = {
    'data/changelog/extension-changelog.manual.md': '## v1.2.1\n### Summary\nNew.\n### Fixed\n- A\n## v1.2\n### Summary\nOld.\n',
    'CHANGELOG.md': '## [1.0.0] - 2025-01-01\n\nFirst.\n',
  };
  const read = (file) => files[file];
  assert.equal(releaseNotes('v1.2.1', read), 'New.\n### Fixed\n- A');
  assert.equal(releaseNotes('1.2', read), 'Old.');
  assert.equal(releaseNotes('1.0.0', read), 'First.');
  assert.throws(() => releaseNotes('1.2.10', read), /no changelog entry/);
});

test('the current version has notes', () => {
  const { version } = JSON.parse(readFileSync(new URL('../extension/package.json', import.meta.url), 'utf8'));
  assert.ok(releaseNotes(version).length > 20);
});

test('adds the split entries of a version, with the marker', () => {
  const read = () => '## v2.0.0.1 (part of 2.0.0, 2027-01-01)\n### Summary\nFirst step.\n\n## v2.0.0\n### Summary\nAll.\n';
  assert.equal(
    releaseNotes('v2.0.0', read),
    'All.\n\n## v2.0.0.1\nPart of 2.0.0. Not a separate store release.\n\nFirst step.',
  );
});
