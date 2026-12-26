import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { shippedBuildFaults } from '../tools/shipped-build-faults';

it('refuses console output and the scripts of archived engines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cqd-build-'));
  mkdirSync(join(dir, 'content-scripts'));
  writeFileSync(join(dir, 'background.js'), 'const consoleless=1;run(consoleless)');
  writeFileSync(join(dir, 'popup.js'), 'try{a()}catch(e){console.warn("x",e)}');
  writeFileSync(join(dir, 'content-scripts/download_all.js'), 'a()');
  writeFileSync(join(dir, 'help.txt'), 'console.log');
  const files = ['background.js', 'popup.js', 'content-scripts/download_all.js', 'help.txt'];
  expect(shippedBuildFaults(dir, files)).toEqual([
    'popup.js: writes to the console (console.warn)',
    'content-scripts/download_all.js: archived engine',
  ]);
});
