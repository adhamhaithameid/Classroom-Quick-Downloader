/** Auto runs V4, and gives a page to Legacy when V4 fails on it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_DELAYS_MS, MAX_UPDATE_ERRORS, createAutoEngine, isAutoChoice } from '../../src/engines/auto/auto-engine';
import { isPageOnFallback, onPageFallbackChange, setPageFallback } from '../../src/engines/auto/page-fallback';
import { engineRegistry } from '../../src/engines/engine-registry';

const CARD = '<a aria-label="Attachment: PDF: a.pdf" href="https://drive.google.com/file/d/abc/view">a.pdf</a>';
const LAST = CHECK_DELAYS_MS.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // jsdom has no layout: every link counts as drawn unless it is hidden.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
  setPageFallback(false);
  engineRegistry.setMode('v4');
  document.body.innerHTML = CARD;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Auto', () => {
  it('is the choice when nothing, or no engine, is stored', () => {
    expect([undefined, 'auto', 'old'].every(isAutoChoice)).toBe(true);
    expect(['v4', 'v2', 'legacy'].some(isAutoChoice)).toBe(false);
  });

  it('gives a page with file cards but no buttons to Legacy, and tells the Legacy scripts', () => {
    const told = vi.fn();
    const off = onPageFallbackChange(told);
    createAutoEngine(true).viewReady();
    vi.advanceTimersByTime(CHECK_DELAYS_MS[0]);
    expect(engineRegistry.getMode()).toBe('v4'); // Google may still fill the page
    vi.advanceTimersByTime(LAST);
    expect(engineRegistry.getMode()).toBe('legacy');
    expect(isPageOnFallback()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    off();
  });

  it.each([
    ['has a button', `${CARD}<button class="cqd-download-btn"></button>`],
    ['has no files', '<p>Hello</p>'],
    ['links to a folder or a form only', '<a aria-label="Class Drive folder" href="https://drive.google.com/drive/folders/x">f</a><a aria-label="Form" href="https://docs.google.com/forms/d/x">q</a>'],
    ['has files that are not visible', `<div hidden>${CARD}</div>`],
    ['has a Drive link in a sentence', '<p>See <a href="https://drive.google.com/file/d/abc/view">this</a></p>'],
  ])('keeps V4 when the page %s', (_name, html) => {
    document.body.innerHTML = html;
    createAutoEngine(true).viewReady();
    vi.advanceTimersByTime(LAST);
    expect(engineRegistry.getMode()).toBe('v4');
  });

  it('changes at once when V4 cannot start, and after repeated errors while it runs', () => {
    createAutoEngine(true).engineFailed('start');
    expect(engineRegistry.getMode()).toBe('legacy');

    engineRegistry.setMode('v4');
    const auto = createAutoEngine(true);
    for (let i = 1; i < MAX_UPDATE_ERRORS; i += 1) auto.engineFailed('update');
    expect(engineRegistry.getMode()).toBe('v4');
    auto.engineFailed('update');
    expect(engineRegistry.getMode()).toBe('legacy');
  });

  it('never overrules a picked engine', () => {
    for (const mode of ['v4', 'v2'] as const) {
      engineRegistry.setMode(mode);
      const picked = createAutoEngine(false);
      picked.viewReady();
      picked.engineFailed('start');
      vi.advanceTimersByTime(LAST);
      expect(engineRegistry.getMode()).toBe(mode);
    }
  });

  it('stops its checks when the view ends, and its fallback when the user picks', () => {
    const auto = createAutoEngine(true);
    auto.viewReady();
    auto.viewGone();
    vi.advanceTimersByTime(LAST);
    expect(engineRegistry.getMode()).toBe('v4');

    auto.engineFailed('start');
    auto.setAuto(true);
    expect(isPageOnFallback()).toBe(false);
  });
});
