// filepath: extension/tests/popup-dark-mode-contrast.guard.test.ts
/**
 * Dark-mode contrast guard (issue #999).
 *
 * stillwater.css flips every --cqd-* token under prefers-color-scheme: dark,
 * so a surface rule stays readable in both themes only while its text and
 * its background move together. #999 was three rules that broke that:
 *   - .cqd-cl-entry painted a literal white card under --cqd-text-main text,
 *     which turns near-white in dark mode, so the changelog went blank;
 *   - .cqd-coffee-button kept its brand yellow but took --cqd-text-main;
 *   - ErrorBoundary read --cqd-text-primary / --cqd-text-secondary, which
 *     no sheet defines, so it fell back to near-black text on a dark card.
 *
 * The guards below are a static scan of the popup and options sources.
 * They cover CSS only (plus token references in the .tsx files). They do
 * not see inline style objects or computed colours. Two checks: every
 * referenced token must exist, and a fixed opaque background in a
 * stylesheet must carry a fixed text colour with it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const EXTENSION_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(EXTENSION_ROOT, rel), 'utf8');

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

const TOKEN_SHEETS = ['src/ui/stillwater.css', 'entrypoints/popup/App.css', 'entrypoints/options/options.css'];
const SURFACE_DIRS = ['entrypoints/popup', 'entrypoints/options'];
const surfaceFiles = (pattern: RegExp): string[] =>
  SURFACE_DIRS.flatMap((dir) =>
    readdirSync(join(EXTENSION_ROOT, dir))
      .filter((name) => pattern.test(name))
      .sort()
      .map((name) => `${dir}/${name}`),
  );
const SURFACE_SHEETS = surfaceFiles(/\.css$/);
const SURFACE_SOURCES = surfaceFiles(/\.(css|tsx)$/);

/**
 * Decorative shapes that paint a fixed colour and hold no text (the 5px
 * flag-preview dots). Anything with a label belongs in the pairing rule.
 */
const DECORATIVE_FIXED_FILLS = new Set([
  '.cqd-flag-pill-comment .cqd-flag-pill-badge',
  '.cqd-flag-pill-edited .cqd-flag-pill-badge',
  '.cqd-flag-pill-both .cqd-flag-pill-badge',
]);

interface Rule {
  selector: string;
  decls: Map<string, string>;
}

/** Flat rules only; @media wrappers are skipped, their inner rules kept. */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = new Map<string, string>();
    for (const decl of m[2].split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) decls.set(decl.slice(0, i).trim(), decl.slice(i + 1).replace('!important', '').trim());
    }
    out.push({ selector: m[1].trim().replace(/\s+/g, ' '), decls });
  }
  return out;
}

/** An opaque colour that never changes with the theme. */
function isFixedOpaque(value: string): boolean {
  if (/var\(/.test(value) || /gradient\(/.test(value)) return false;
  if (/^(white|black)$/i.test(value) || /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return true;
  const rgba = value.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/i);
  return rgba ? Number.parseFloat(rgba[1]) >= 0.5 : /^rgb\(/i.test(value);
}

/** Token names a sheet defines (`--cqd-x:`), ignoring commented-out text. */
const definedTokens = (text: string): string[] =>
  [...stripComments(text).matchAll(/(--cqd-[a-z0-9-]+)\s*:/g)].map((m) => m[1]);

/** Token names a source reads (`var(--cqd-x`), ignoring commented-out text. */
const readTokens = (text: string): string[] =>
  [...stripComments(text).matchAll(/var\(\s*(--cqd-[a-z0-9-]+)/g)].map((m) => m[1]);

describe('popup dark-mode contrast guard (#999)', () => {
  it('every --cqd-* token the surfaces read is defined', () => {
    const defined = new Set(TOKEN_SHEETS.flatMap((f) => definedTokens(read(f))));
    const missing = SURFACE_SOURCES.flatMap((f) =>
      readTokens(read(f))
        .filter((token) => !defined.has(token))
        .map((token) => `${f}: ${token}`),
    );
    expect(missing).toEqual([]);
  });

  it('a commented-out token definition does not count as defined', () => {
    expect(definedTokens('/* --cqd-ghost: red; */ :root { --cqd-real: blue; }')).toEqual(['--cqd-real']);
    expect(readTokens('/* color: var(--cqd-ghost); */ a { color: var(--cqd-real); }')).toEqual(['--cqd-real']);
  });

  it('a fixed opaque background always carries a fixed text colour', () => {
    const offenders = SURFACE_SHEETS.flatMap((f) =>
      rules(read(f))
        .filter(({ selector, decls }) => {
          const bg = decls.get('background') ?? decls.get('background-color');
          if (!bg || !isFixedOpaque(bg) || DECORATIVE_FIXED_FILLS.has(selector)) return false;
          const color = decls.get('color');
          return !color || !isFixedOpaque(color);
        })
        .map(({ selector }) => `${f}: ${selector}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the coffee label and the unseen badge keep their pinned colours', () => {
    const popup = rules(read('entrypoints/popup/App.css'));
    const find = (sel: string) => popup.find((r) => r.selector === sel)?.decls;
    expect(find('.cqd-coffee-button')?.get('color')).toBe('#0f1419');
    expect(find('.cqd-version-unseen')?.get('color')).toBe('var(--cqd-on-accent)');
  });
});
