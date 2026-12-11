// filepath: extension/tests/import-boundaries.guard.test.ts
// ============================================================================
// IMPORT BOUNDARIES GUARD
//
// AGENTS.md: runtime surfaces live in entrypoints/; src/ is pure logic only.
// These rules keep the layers apart so a bundle does not pull in another
// surface's listeners and side effects.
//
//   1. src/ never imports from entrypoints/.
//      KNOWN_SRC_OFFENDERS is a ratchet: it lists the files that broke the
//      rule when this guard landed. It may only shrink. A new offender fails,
//      and a listed file that is fixed must leave the list.
//   2. UI surfaces (popup, options, diagnostics) and content scripts never
//      import the background service worker.
//   3. The background never imports a UI surface.
// ============================================================================

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve, sep } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const KNOWN_SRC_OFFENDERS = new Set([
  'src/detection/index.ts',
  'src/download-all/button-controller.ts',
  'src/download-all/cancel-handler.ts',
  'src/download-all/refresh.ts',
  'src/download/index.ts',
  'src/i18n/index.ts',
  'src/shared/analytics.ts',
  'src/student_work/button.ts',
  'src/ui/index.ts',
  'src/v2/decision/keyword-loader.ts',
]);

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listSources(full));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const toPosix = (p: string) => p.split(sep).join('/');

/** Repo-relative targets of every relative import, export-from and import(). */
function importTargets(file: string): string[] {
  const src = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"](\.{1,2}\/[^'"]+)['"]/gm;
  const targets: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    targets.push(toPosix(relative(root, resolve(dirname(file), m[1]))));
  }
  return targets;
}

const srcFiles = listSources(join(root, 'src'));
const entryFiles = listSources(join(root, 'entrypoints'));
const rel = (f: string) => toPosix(relative(root, f));

describe('import boundaries guard', () => {
  it('scanned a meaningful number of files', () => {
    expect(srcFiles.length).toBeGreaterThan(50);
    expect(entryFiles.length).toBeGreaterThan(20);
  });

  it('src/ does not import from entrypoints/ (ratchet)', () => {
    const offenders = srcFiles
      .filter((f) => importTargets(f).some((t) => t.startsWith('entrypoints/')))
      .map(rel)
      .sort();
    const added = offenders.filter((f) => !KNOWN_SRC_OFFENDERS.has(f));
    const fixed = [...KNOWN_SRC_OFFENDERS].filter((f) => !offenders.includes(f));
    expect(added, 'new src/ file imports entrypoints/: move the shared code into src/').toEqual([]);
    expect(fixed, 'fixed: remove these from KNOWN_SRC_OFFENDERS').toEqual([]);
  });

  it('UI surfaces and content scripts never import the background', () => {
    const offenders = entryFiles
      .filter((f) => !rel(f).startsWith('entrypoints/background/'))
      .filter((f) => importTargets(f).some((t) => t.startsWith('entrypoints/background/')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('the background never imports a UI surface', () => {
    const ui = /^entrypoints\/(popup|options|diagnostics)\//;
    const offenders = entryFiles
      .filter((f) => rel(f).startsWith('entrypoints/background/'))
      .filter((f) => importTargets(f).some((t) => ui.test(t)))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
