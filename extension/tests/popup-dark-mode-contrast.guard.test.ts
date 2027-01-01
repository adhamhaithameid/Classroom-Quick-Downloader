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
 * not see inline style objects or computed colours. Three checks: every
 * referenced token must exist, a fixed opaque background in a stylesheet
 * must carry a fixed text colour with it, and no rule may paint a fixed
 * light background (a white card stays white in dark mode, even when its
 * text is pinned dark too).
 *
 * A token counts as fixed when the dark block does not change its value
 * (for example --cqd-on-brand), so a rule can name it instead of a literal.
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

/** Shapes that paint a fixed colour and hold no text: the dot, the board and its tools, the switches. */
const DECORATIVE_FIXED_FILLS = new Set([
  ".cqd-dot[data-on='true'], .cqd-dot[data-on='true']::after",
  '.cqd-board',
  '.cqd-off .cqd-board',
  '.cqd-eraser::after',
  ".cqd-setting [role='switch']::before",
  ".cqd-setting [role='switch']:checked",
]);

/**
 * Rules that may paint a fixed light background on purpose. Each entry
 * needs a comment that says why the surface must not follow the theme.
 */
const FIXED_LIGHT_BACKGROUND_ALLOWLIST = new Set<string>([
  // The white thumb of a switch, on a green or gray track.
  ".cqd-setting [role='switch']::before",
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

/** Token name -> value, from the first `:root` block after `start`. */
function rootTokens(css: string, start = 0): Map<string, string> {
  const body = stripComments(css).slice(start).match(/:root\s*\{([^{}]*)\}/)?.[1] ?? '';
  return new Map([...body.matchAll(/(--cqd-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** Tokens whose value the dark theme leaves alone: they are fixed colours. */
const FIXED_TOKENS: Map<string, string> = (() => {
  const sheet = stripComments(read('src/ui/stillwater.css'));
  const darkAt = sheet.indexOf('@media (prefers-color-scheme: dark)');
  const light = rootTokens(sheet);
  const dark = darkAt >= 0 ? rootTokens(sheet, darkAt) : new Map<string, string>();
  return new Map([...light].filter(([name, value]) => (dark.get(name) ?? value) === value));
})();

/** Swap a lone `var(--cqd-x)` for its value when the token is fixed. */
const resolveFixed = (value: string): string =>
  value.replace(/^var\(\s*(--cqd-[a-z0-9-]+)\s*\)$/, (whole, name: string) => FIXED_TOKENS.get(name) ?? whole);

/** An opaque colour that never changes with the theme. */
function isFixedOpaque(raw: string): boolean {
  const value = resolveFixed(raw);
  if (/var\(/.test(value) || /gradient\(/.test(value)) return false;
  if (/^(white|black)$/i.test(value) || /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return true;
  const rgba = value.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/i);
  return rgba ? Number.parseFloat(rgba[1]) >= 0.5 : /^rgb\(/i.test(value);
}

/** A fixed colour light enough that dark-mode text on it, or the card itself, fails. */
function isFixedLight(raw: string): boolean {
  const value = resolveFixed(raw).toLowerCase();
  if (!isFixedOpaque(value)) return false;
  if (value === 'white') return true;
  let rgb: number[] | undefined;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  } else {
    rgb = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)?.slice(1, 4).map(Number);
  }
  if (!rgb) return false;
  // WCAG relative luminance; 0.8 catches white and near-white greys but
  // not saturated brand fills such as the coffee yellow (about 0.73).
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b >= 0.8;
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

  it('no surface paints a fixed light background outside the allowlist', () => {
    const offenders = SURFACE_SHEETS.flatMap((f) =>
      rules(read(f))
        .filter(({ selector, decls }) => {
          const bg = decls.get('background') ?? decls.get('background-color');
          return !!bg && isFixedLight(bg) && !FIXED_LIGHT_BACKGROUND_ALLOWLIST.has(selector);
        })
        .map(({ selector }) => `${f}: ${selector}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the light-background check catches white cards even with pinned text', () => {
    for (const bg of ['#fff', '#FFFFFF', 'white', '#fafafa', 'rgb(250, 250, 250)', 'rgba(255,255,255,0.9)']) {
      expect(isFixedLight(bg), bg).toBe(true);
    }
    for (const bg of ['#ffdd00', '#6e5494', 'rgba(255,255,255,0.3)', 'var(--cqd-bg)', 'var(--cqd-on-brand)']) {
      expect(isFixedLight(bg), bg).toBe(false);
    }
  });

  it('a token the dark theme does not change counts as a fixed colour', () => {
    expect(FIXED_TOKENS.get('--cqd-on-brand')).toBe('#0f1419');
    expect(FIXED_TOKENS.has('--cqd-text-main')).toBe(false);
    expect(isFixedOpaque('var(--cqd-on-brand)')).toBe(true);
    expect(isFixedOpaque('var(--cqd-text-main)')).toBe(false);
  });

  it('the coffee label keeps its pinned colour', () => {
    const coffee = rules(read('entrypoints/popup/App.css')).find((r) => r.selector === '.cqd-app .cqd-coffee');
    expect(coffee?.decls.get('color')).toBe('var(--cqd-on-brand)');
  });

  it('every text of the popup is 4.5:1 on its surfaces, in both themes', () => {
    const popup = rules(read('entrypoints/popup/App.css'));
    const light = popup.find((r) => r.selector === '.cqd-app')!.decls;
    const dark = new Map([...light, ...popup.find((r) => r.selector === '.cqd-app.cqd-dark')!.decls]);
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const weak: string[] = [];
    for (const [theme, tokens] of [['light', light], ['dark', dark]] as const) {
      for (const text of ['ink', 'soft', 'green', 'red-ink']) {
        for (const back of ['back', 'face', 'hover']) {
          const [a, b] = [luminance(tokens.get(`--cqd-${text}`)!), luminance(tokens.get(`--cqd-${back}`)!)];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) weak.push(`${theme}: ${text} on ${back} ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(weak).toEqual([]);
  });
});
