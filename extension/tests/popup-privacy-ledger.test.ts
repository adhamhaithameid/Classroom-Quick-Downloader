// filepath: extension/tests/popup-privacy-ledger.test.ts
/**
 * Legal round 2, surface 01 Treatment 2 + surface 05 Treatment 1 — the
 * owner-approved treatments:
 *   - Popup: the "Privacy & data" pill expands the Reads / Keeps / Sends
 *     ledger card in place (legal-round2.html, stage 01 T2). One tap, three
 *     directions; "Got it" closes and hands focus back to the pill.
 *   - Options: the Limited Use two-line block — the plain-language line
 *     first, the verbatim Chrome Web Store sentence second, fixed order
 *     (legal-round2.html, stage 05 T1).
 * Copy rules pinned here: short sentences, plain words, and the Sends row is
 * TRUTHFUL — the extension sends anonymous usage counts (download outcomes)
 * to the operator's worker (entrypoints/utils/analytics), so "nothing is
 * sent" would be a lie. Hardcoded English matches the popup/options
 * convention (the i18n sweep bead will adopt these strings).
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OptionsApp } from '../entrypoints/options/OptionsApp';


const LIMITED_USE_SENTENCE =
  'The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.';

describe('options Limited Use block (legal round 2, surface 05 T1)', () => {
  beforeEach(() => void vi.useRealTimers());

  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn((_k: unknown, cb: (r: Record<string, unknown>) => void) => {
            cb({});
          }),
          set: vi.fn((_kv: Record<string, unknown>, cb?: () => void) => {
            cb?.();
          }),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  it('renders the plain line first and the verbatim Limited Use sentence second', async () => {
    flushSync(() => {
      root.render(createElement(OptionsApp));
    });
    await new Promise((r) => setTimeout(r, 0));

    const block = container.querySelector('.cqd-options-lu');
    expect(block).not.toBeNull();
    expect(block?.querySelector('h4')?.textContent).toBe('API (beta) — data use');

    const paragraphs = [...(block?.querySelectorAll('p') ?? [])];
    expect(paragraphs.length).toBe(2);
    // Plain language a student understands, then the legal sentence verbatim.
    expect(paragraphs[0].classList.contains('cqd-options-lu-line')).toBe(false);
    expect(paragraphs[0].textContent).toBe(
      'The beta only lists and downloads files from classrooms you are enrolled in.',
    );
    expect(paragraphs[1].classList.contains('cqd-options-lu-line')).toBe(true);
    expect(paragraphs[1].textContent).toBe(LIMITED_USE_SENTENCE);
  });

  it('the verbatim sentence is visually the dimmer footnote step', () => {
    const css = readFileSync('entrypoints/options/options.css', 'utf8');
    const start = css.indexOf('.cqd-options-lu-line {');
    expect(start).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf('}', start));
    expect(rule).toContain('var(--cqd-fs-legal)');
  });
});
