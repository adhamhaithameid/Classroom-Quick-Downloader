/** The one download button (src/ui/download-button) that every engine draws. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CANCEL_ARM_MS,
  createDownloadButton,
  getDownloadButtonState,
  isCancelArmed,
  setDownloadButtonState,
  settleOnCard,
  type ButtonState,
} from '../src/ui/download-button/button';
import { groupStateOf, showGroup } from '../src/ui/download-button/group-view';
import { BUTTON_SHEET, BUTTON_SHEET_ID } from '../src/ui/download-button/sheet';
import { setUiTranslator } from '../src/v2/render/ui-text';
import { renderBatch } from '../src/v2/render/button-renderer';
import { createDownloadButton as createV1Button } from '../entrypoints/content/button-factory';
import { createStudentWorkButton } from '../src/student_work/button';
import { t } from '../entrypoints/content/i18n';
import { handleSingleDownloadClickV2, wireDownloadPath } from '../src/v2/render/download-controller';
import { createEventBus } from '../src/bus/event-bus';
import type { PageTopicMap } from '../src/contracts/topics';
import type { PlacementDecision } from '../src/engines/types';
import type { ScannedFile } from '../src/v2/model/dom-scanner';

const REASON = 'Your Google accounts do not have access to this file.';
const STATES: ButtonState[] = ['idle', 'loading', 'trying', 'success', 'error', 'cancelled'];

const label = (b: Element) => b.querySelector('.cqd-label, .cqd-download-all-main')?.textContent;
const sub = (b: Element) => b.querySelector('.cqd-error-detail, .cqd-download-all-sub')?.textContent;
const file = (name = 'essay.pdf') => {
  const button = createDownloadButton('file', { name });
  document.body.append(button);
  return button;
};

beforeEach(() => {
  document.body.innerHTML = '';
  document.getElementById(BUTTON_SHEET_ID)?.remove();
});
afterEach(() => setUiTranslator((key) => t(key)));

describe('one button for every engine', () => {
  /** Markup and classes, without the data each engine keeps on the button. */
  const shape = (button: Element) => {
    const copy = button.cloneNode(true) as HTMLElement;
    for (const { name } of Array.from(copy.attributes)) {
      if (!['class', 'type', 'data-state', 'data-cqd-scope', 'aria-label'].includes(name)) copy.removeAttribute(name);
    }
    copy.classList.remove('cqd-on-card'); // only its place in the page
    return copy.outerHTML;
  };

  it('V1, V2 to V4, and the student-work pages draw the same button', () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const url = 'https://drive.google.com/file/d/1nYQPtJQJXW_LvVfo2jMLJmQlVC17zmRX/view';
    const meta = { name: 'essay.pdf', ext: 'pdf', kind: 'other' as const };
    const scanned = { canonicalId: 'drive-1', element: slot, idSource: 'url-parse', name: 'essay.pdf', ext: 'pdf', downloadUrl: url };
    const [v2] = renderBatch(
      [{ fileId: 'drive-1', targetElement: slot, insertionPoint: 'append', reasonCodes: [] } as unknown as PlacementDecision],
      new Map([['drive-1', scanned as ScannedFile]]),
    );
    expect(shape(createV1Button(slot, url, meta))).toBe(shape(v2!));
    expect(shape(createStudentWorkButton(url, meta))).toBe(shape(v2!));
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });

  it('keeps the look of v1.5.5 that the owner chose', () => {
    // Blue circle of 40 px, 120 ms, orange to cancel, green, red. No later look.
    // The shades changed in 2027-01 (owner: readable in light and dark).
    for (const part of ['#005DD7', '#B34700', '#007A2E', '#CF2A1E', '40px', '120ms cubic-bezier(0.2, 0, 0, 1)', 'cqd-spin 0.65s']) {
      expect(BUTTON_SHEET).toContain(part);
    }
    expect(BUTTON_SHEET).not.toMatch(/water|slosh|wave|crest|#FFD93D/i);
  });

  it('has words that can be read on every state color, and an edge on the page', () => {
    const value = (block: string, name: string): string => new RegExp(`--cqd-${name}: (#[0-9A-Fa-f]{6})`).exec(block)![1]!;
    const lum = (color: string): number => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const ratio = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const light = /\n\.cqd-btn \{([\s\S]*?)\}/.exec(BUTTON_SHEET)![1]!;
    const dark = /\n\.cqd-btn\.cqd-theme-dark \{([\s\S]*?)\}/.exec(BUTTON_SHEET)![1]!;
    for (const [block, pages] of [[light, ['#ffffff', '#f0f4f9']], [dark, ['#131314', '#1e1f20', '#282a2c']]] as const) {
      for (const name of ['blue', 'green', 'red', 'orange']) {
        expect(ratio(value(block, 'ink'), value(block, name)), name).toBeGreaterThanOrEqual(4.5);
        for (const page of pages) expect(ratio(value(block, name), page), `${name} on ${page}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('honours less motion from the system and from the popup', () => {
    expect(BUTTON_SHEET).toMatch(/prefers-reduced-motion: reduce[\s\S]*?transition: none !important/);
    expect(BUTTON_SHEET).toMatch(/html\.cqd-reduce-motion[\s\S]*?transition: none !important/);
  });
});

describe('the words', () => {
  it('uses a different word for a file, a post and a classroom', () => {
    expect(label(createDownloadButton('file'))).toBe('Download');
    expect(label(createDownloadButton('post', { count: 3 }))).toBe('Download post');
    expect(label(createDownloadButton('class', { count: 40 }))).toBe('Download all classroom');
  });

  it('says how many files, in the singular too', () => {
    expect(sub(createDownloadButton('post', { count: 3 }))).toBe('3 files');
    expect(sub(createDownloadButton('class', { count: 1 }))).toBe('1 file');
  });

  it('uses the page language, and never falls back to English in the middle of it', () => {
    setUiTranslator((key) => ({ download: 'Muat', downloadAll: 'Muat kabeh' })[key as string] ?? key);
    expect(label(createDownloadButton('post', { count: 2 }))).toBe('Muat kabeh');
    setUiTranslator((key) => ({ download: 'Herunterladen', downloadPost: 'Beitrag herunterladen' })[key as string] ?? key);
    expect(label(createDownloadButton('post', { count: 2 }))).toBe('Beitrag herunterladen');
  });
});

describe('states of a file button', () => {
  it.each(STATES)('%s: class, data-state and busy flag agree', (state) => {
    const button = file();
    setDownloadButtonState(button, state);
    expect(getDownloadButtonState(button)).toBe(state);
    expect(button.classList.contains(`cqd-${state}`)).toBe(true);
    expect(button.hasAttribute('aria-busy')).toBe(state === 'loading' || state === 'trying');
    expect(button.disabled).toBe(state === 'cancelled');
  });

  it('says "Error" and holds the reason', () => {
    const button = file();
    setDownloadButtonState(button, 'error', { message: REASON });
    expect(label(button)).toBe('Error');
    expect(sub(button)).toBe(REASON);
    expect(button.getAttribute('aria-label')).toBe(`Error, essay.pdf, ${REASON}`);
  });

  it('starts its accessible name with the visible word (WCAG 2.5.3)', () => {
    const button = file();
    for (const state of STATES) {
      setDownloadButtonState(button, state);
      expect(button.getAttribute('aria-label')?.startsWith(label(button)!)).toBe(true);
    }
  });

  it('tells a screen reader the result of the button the user is on, and no other', () => {
    const used = file('used.pdf');
    const other = file('other.pdf');
    used.focus();
    setDownloadButtonState(other, 'success');
    expect(document.querySelector('[role="status"]')?.textContent ?? '').not.toContain('other.pdf');
    setDownloadButtonState(used, 'success');
    expect(document.querySelector('[role="status"]')?.textContent).toContain('used.pdf');
  });

  it('writes nothing when the state did not change', async () => {
    const button = file();
    setDownloadButtonState(button, 'loading');
    const seen = vi.fn();
    const observer = new MutationObserver(seen);
    observer.observe(button, { attributes: true, childList: true, subtree: true, characterData: true });
    setDownloadButtonState(button, 'loading');
    await Promise.resolve();
    expect(seen).not.toHaveBeenCalled();
    observer.disconnect();
  });
});

describe('cancel', () => {
  it('is not offered in the time of a double click', () => {
    const button = file();
    setDownloadButtonState(button, 'loading');
    expect(isCancelArmed(button)).toBe(false);
    vi.advanceTimersByTime(CANCEL_ARM_MS);
    expect(isCancelArmed(button)).toBe(true);
    setDownloadButtonState(button, 'trying');
    expect(isCancelArmed(button)).toBe(true);
    setDownloadButtonState(button, 'success');
    expect(isCancelArmed(button)).toBe(false);
  });
});

describe('groups', () => {
  const counts = { active: true, busy: false, cancelled: false, done: 0, failed: 0, total: 4 };

  it.each([
    [{ ...counts, active: false }, 'idle'],
    [{ ...counts, busy: true, done: 1 }, 'loading'],
    [{ ...counts, done: 2 }, 'loading'],
    [{ ...counts, done: 4 }, 'success'],
    [{ ...counts, done: 3, failed: 1 }, 'error'],
    [{ ...counts, busy: true, cancelled: true }, 'cancelled'],
  ] as const)('%o shows %s', (given, state) => {
    expect(groupStateOf(given)).toBe(state);
  });

  it('counts files and fills with green as they finish', () => {
    const button = createDownloadButton('post', { count: 4 });
    showGroup(button, { ...counts, busy: true, done: 1 });
    expect(sub(button)).toBe('1 / 4');
    expect(button.style.getPropertyValue('--cqd-progress')).toBe('25');
  });

  it('offers to run only the files that failed', () => {
    const button = createDownloadButton('post', { count: 4 });
    showGroup(button, { ...counts, done: 3, failed: 1 });
    expect(label(button)).toBe('Try again');
    expect(sub(button)).toBe('1 file');
    expect(button.classList.contains('cqd-all-partial')).toBe(true);
  });
});

describe('its place', () => {
  it('floats on a file card, and stays in the line in a sentence', () => {
    document.body.innerHTML = '<div id="card"><a>essay.pdf</a></div><p id="text">Read <a>the sheet</a> first.</p>';
    const [onCard, inText] = ['card', 'text'].map((id) => {
      const button = createDownloadButton('file');
      document.getElementById(id)!.append(button);
      settleOnCard(button);
      return button.classList.contains('cqd-on-card');
    });
    expect([onCard, inText]).toEqual([true, false]);
  });
});

describe('a failed download in V2 to V4', () => {
  const requests: string[] = [];
  let bus: ReturnType<typeof createEventBus<PageTopicMap>>;
  let off: () => void;
  beforeEach(() => {
    requests.length = 0;
    bus = createEventBus<PageTopicMap>();
    off = wireDownloadPath(bus, { sendMessage: vi.fn() });
    bus.subscribe('download:requested', ({ requestId }) => void requests.push(requestId));
  });
  afterEach(() => off());
  const click = (button: HTMLButtonElement) =>
    handleSingleDownloadClickV2(button, 'drive-1', 'https://drive.google.com/x', 'essay.pdf', 'pdf');
  const fail = (requestId: string) =>
    bus.publish('download:settled', { requestId, outcome: { status: 'failed', detail: REASON } });

  it('keeps its reason for ten seconds', () => {
    const button = file();
    fail(click(button)!);
    vi.advanceTimersByTime(9_000);
    expect(getDownloadButtonState(button)).toBe('error');
    vi.advanceTimersByTime(1_500);
    expect(getDownloadButtonState(button)).toBe('idle');
  });

  it('starts again on the next click, and the old reset does not stop it', () => {
    const button = file();
    fail(click(button)!);
    expect(click(button)).not.toBeNull();
    expect(requests).toHaveLength(2);
    vi.advanceTimersByTime(12_000);
    expect(getDownloadButtonState(button)).toBe('loading');
  });

  it('does not cancel on a double click', () => {
    const button = file();
    click(button);
    click(button);
    expect(getDownloadButtonState(button)).toBe('loading');
    expect(requests).toHaveLength(1);
  });
});
