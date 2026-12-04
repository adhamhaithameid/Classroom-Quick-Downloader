// filepath: extension/tests/popup-document-title.test.ts
/**
 * The popup document title is the name of the extension. The title was the
 * WXT placeholder "Default Popup Title", which shows in the tab list and in
 * the inspector. The title must equal the manifest name, so the two cannot
 * drift apart.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const EXTENSION_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(EXTENSION_ROOT, rel), 'utf8');

describe('popup document title', () => {
  it('equals the manifest name of the extension', () => {
    const html = read('entrypoints/popup/index.html');
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1];
    const manifestName = /name:\s*"([^"]+)"/.exec(read('wxt.config.ts'))?.[1];

    expect(manifestName).toBeTruthy();
    expect(title).toBe(manifestName);
  });
});
