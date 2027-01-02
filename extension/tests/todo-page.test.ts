/**
 * The To-do page (/a/not-turned-in, /a/missing, /a/turned-in), on cleaned copies
 * of the real page in English and Arabic. The click in a real browser is in
 * tests/e2e/page-features.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { setDownloadButtonState } from '../src/ui/download-button/button';
import * as runner from '../src/v2/render/download-all-controller';
import * as reader from '../src/v2/render/page/class-reader';
import { installPageFeatures } from '../src/v2/render/page';
import { readWeekday } from '../src/v2/render/page/due-date';

/** Monday. The copies were taken in the weeks before. */
const NOW = new Date(2026, 11, 28, 10, 0);
const TABS = ['not-turned-in', 'missing', 'turned-in'] as const;
type Tab = (typeof TABS)[number];
const ROWS: Record<Tab, number> = {} as Record<Tab, number>;

function show(tab: Tab, lang = 'en', path = `/a/${tab}/all`): void {
  const html = readFileSync(resolve(process.cwd(), `tests/fixtures/classroom/todo-${tab}-${lang}.html`), 'utf8');
  const copy = new DOMParser().parseFromString(html, 'text/html');
  history.replaceState(null, '', path);
  document.documentElement.lang = copy.documentElement.lang;
  document.documentElement.dir = copy.documentElement.dir;
  document.body.innerHTML = copy.body.innerHTML;
  ROWS[tab] = document.querySelectorAll('ol > li').length;
}

const rows = (): Element[] => [...document.querySelectorAll('ol > li')];
const buttons = (): NodeListOf<HTMLButtonElement> => document.querySelectorAll('li .cqd-download-all-btn');
const tagsOf = (row: Element): string[] => [...row.querySelectorAll('.cqd-mark')].map((el) => el.textContent!);
/** The page features wait for the end of a burst of changes. */
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(200);

let uninstall: (() => void) | undefined;
const install = async (): Promise<void> => {
  uninstall = await installPageFeatures();
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  sessionStorage.clear();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
  document.body.innerHTML = '';
});

describe('the To-do addresses', () => {
  it.each(['/a/not-turned-in/all', '/u/1/a/missing/all', '/u/0/a/turned-in/all', '/a/turned-in/NzAwMDAwMDAwMTAz'])('knows %s', async (path) => {
    show('turned-in', 'en', path);
    await install();
    expect(buttons()).toHaveLength(ROWS['turned-in']);
  });

  it.each(['/a/assigned/all', '/h', '/c/MTIz'])('leaves %s alone', async (path) => {
    show('turned-in', 'en', path);
    await install();
    expect(buttons()).toHaveLength(0);
  });

  it('sees the page that comes without a reload', async () => {
    history.replaceState(null, '', '/h');
    await install();
    const copy = readFileSync(resolve(process.cwd(), 'tests/fixtures/classroom/todo-missing-en.html'), 'utf8');
    history.pushState(null, '', '/u/0/a/missing/all');
    document.body.innerHTML = new DOMParser().parseFromString(copy, 'text/html').body.innerHTML;
    await settle();
    expect(buttons().length).toBeGreaterThan(0);
    expect(buttons()).toHaveLength(rows().length);
  });
});

describe('due date tags', () => {
  // A past day gets no tag, as on class pages: the page shows red dates and its own sections.
  it('Missing: no tags for a day that passed', async () => {
    show('missing');
    await install();
    expect(rows().flatMap(tagsOf)).toEqual([]);
    expect(document.querySelectorAll('[data-cqd-due]')).toHaveLength(0);
  });

  it('To-do: a date, and a weekday with a time; not the day of the post', async () => {
    show('not-turned-in');
    // The two forms of a date on this page (the copy has rows without one only).
    const marks = [...document.querySelectorAll('[data-stream-item-id]')];
    marks[0]!.insertAdjacentHTML('beforeend', '<div><p>Saturday, Jan 2, 2027</p><div><p>Saturday</p><p>Jan 2, 2027</p></div></div>');
    marks[1]!.insertAdjacentHTML('beforeend', '<div><p>Tuesday, 11:59 PM</p><div><p>Tuesday</p><p>11:59 PM</p></div></div>');
    await install();
    const [first, second, ...others] = rows();
    expect(tagsOf(first!)).toEqual(['In 5 days']);
    expect(tagsOf(second!)).toEqual(['Tomorrow · 1d 13h']);
    expect(others.flatMap(tagsOf)).toEqual([]);
    expect(first!.querySelector('[data-cqd-due]')).not.toBeNull();
  });

  const dated = (text: string): void => {
    document.querySelector('[data-stream-item-id]')!.insertAdjacentHTML('beforeend', `<div><p>${text}</p></div>`);
  };

  it('reads the Arabic words', async () => {
    show('not-turned-in', 'ar');
    dated('الثلاثاء، 11:59 م');
    await install();
    expect(tagsOf(rows()[0]!).join()).toMatch(/[\u0600-\u06ff]/);
  });

  it('stands outside the title, which Google cuts', async () => {
    show('not-turned-in');
    dated('Saturday, Jan 2, 2027');
    await install();
    const mark = rows()[0]!.querySelector('.cqd-mark')!;
    expect(mark.closest('p')).toBeNull();
    expect(mark.closest('[data-stream-item-id]')).not.toBeNull();
  });

  it.each([
    ['Saturday, 11:59 PM', new Date(2027, 0, 2, 23, 0)],
    ['Friday, 11:59 PM', new Date(2027, 0, 1, 23, 0)],
  ])('"%s" passes while the page is open: no tag for the next week', async (text, start) => {
    vi.setSystemTime(start);
    show('not-turned-in');
    dated(text);
    await install();
    expect(tagsOf(rows()[0]!)).toEqual([expect.stringContaining('Today')]);
    await vi.advanceTimersByTimeAsync(70 * 60_000);
    await settle();
    expect(tagsOf(rows()[0]!)).toEqual([]);
  });

  it('none on Done', async () => {
    show('turned-in');
    document.querySelector('[data-stream-item-id]')!.insertAdjacentHTML('beforeend', '<div><p>Saturday, Jan 2, 2027</p></div>');
    await install();
    expect(document.querySelectorAll('.cqd-mark')).toHaveLength(0);
  });
});

describe('the button of a row', () => {
  it.each(TABS.flatMap((tab) => ['en', 'ar'].map((lang) => [tab, lang] as const)))('stands on each row of %s (%s), outside the link, and nothing is read', async (tab, lang) => {
    const read = vi.spyOn(reader, 'readClasswork');
    show(tab, lang);
    await install();
    expect(buttons()).toHaveLength(ROWS[tab]);
    for (const row of rows()) {
      expect(row.querySelectorAll('.cqd-download-all-btn')).toHaveLength(1);
      expect(row.querySelector('a .cqd-download-all-btn')).toBeNull();
    }
    expect(buttons()[0]!.getAttribute('aria-label')).toContain('Example title 1');
    expect(read).not.toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('adds no flags: a row says nothing about comments or edits', async () => {
    show('turned-in');
    await install();
    expect(buttons().length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.cqd-flag, .cqd-flag-tag')).toHaveLength(0);
  });
});

describe('rows that come later', () => {
  it('get the same, once', async () => {
    show('not-turned-in');
    document.querySelector('[data-stream-item-id]')!.insertAdjacentHTML('beforeend', '<div><p>Saturday, Jan 2, 2027</p></div>');
    await install();
    const before = buttons().length;
    const first = rows()[0]!;
    const copy = first.cloneNode(true) as Element;
    copy.querySelectorAll('[data-cqd-injected]').forEach((el) => el.remove());
    copy.querySelector('[data-stream-item-id]')!.setAttribute('data-stream-item-id', '700000000999');
    first.parentElement!.append(copy);
    await settle();
    await settle();
    expect(buttons()).toHaveLength(before + 1);
    expect(tagsOf(copy)).toHaveLength(1);
    for (const row of rows()) {
      expect(row.querySelectorAll('.cqd-todo-box').length).toBe(1);
      expect(row.querySelectorAll('.cqd-marks').length).toBeLessThanOrEqual(1);
    }
  });
});

describe('the name of a row button', () => {
  it('keeps the title of its post in every state', async () => {
    show('missing');
    await install();
    const button = buttons()[0]!;
    for (const state of ['loading', 'error', 'success', 'idle'] as const) {
      setDownloadButtonState(button, state);
      expect(button.getAttribute('aria-label'), state).toContain('Example title 1');
      expect(button.title, state).toContain('Example title 1');
    }
  });
});

describe('a weekday without a date', () => {
  // NOW is a Monday. The week of Google is Sunday to Saturday: the copy of Saturday,
  // January 2 has "Sunday" under "This week" and "Saturday, Dec 26" under "Last week".
  const read = (text: string): number | undefined => readWeekday(text, NOW, 'en')?.days;

  it('is a day of this week that is still to come', () => {
    expect([read('Monday, 11:59 PM'), read('Tuesday, 9:00 AM'), read('Saturday, 11:59 PM')]).toEqual([0, 1, 5]);
    // Passed: yesterday, and this morning.
    expect([read('Sunday, 11:59 PM'), read('Monday, 9:00 AM')]).toEqual([undefined, undefined]);
  });

  it('is not read from a date, or without a time', () => {
    expect([read('Saturday, Jan 2, 2027 11:59 PM'), read('Saturday'), read('Posted Saturday')]).toEqual([undefined, undefined, undefined]);
  });

  it('does not take a letter of the name for "PM"', () => {
    // "Thursday, 9:00 AM": the name of the day holds the Arabic letter for PM.
    expect(readWeekday('الخميس، 9:00 ص', NOW, 'ar')?.at?.getHours()).toBe(9);
  });

  it('makes the date format of a language once', () => {
    readWeekday('Tuesday, 11:59 PM', NOW, 'en-GB');
    const made = vi.spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 20; i += 1) readWeekday('Tuesday, 11:59 PM', NOW, 'en-GB');
    expect(made).not.toHaveBeenCalled();
  });
});

describe('a click on the button of a row', () => {
  /** jsdom can not make a click of a person, so the test calls what listens. */
  const handlers = new Map<EventTarget, (event: unknown) => void>();
  const click = async (at: number, isTrusted = true): Promise<{ preventDefault: ReturnType<typeof vi.fn> }> => {
    const button = buttons()[at]!;
    const event = { isTrusted, currentTarget: button, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    handlers.get(button)!(event);
    await vi.advanceTimersByTimeAsync(0);
    return event;
  };
  const stateOf = (at: number): string | undefined => buttons()[at]!.dataset.state;
  const idOf = (at: number): string => rows()[at]!.querySelector('[data-stream-item-id]')!.getAttribute('data-stream-item-id')!;
  const post = (at: number, files: number): reader.ReadPost => ({
    id: idOf(at),
    title: 'Example',
    files: Array.from({ length: files }, (_, n) => ({ id: `file-${n}`, url: `https://drive.google.com/file/d/file-${n}/view`, name: `${n}.pdf` })),
  }) as reader.ReadPost;
  let read: MockInstance<typeof reader.readClasswork>;
  let run: MockInstance<typeof runner.handleDownloadAllClickV2>;

  beforeEach(async () => {
    handlers.clear();
    const listen = EventTarget.prototype.addEventListener;
    vi.spyOn(HTMLButtonElement.prototype, 'addEventListener').mockImplementation(function (this: HTMLButtonElement, type: string, handler: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
      if (type === 'click' && !handlers.has(this)) handlers.set(this, handler as never);
      listen.call(this, type, handler, options);
    });
    read = vi.spyOn(reader, 'readClasswork');
    run = vi.spyOn(runner, 'handleDownloadAllClickV2').mockImplementation(() => undefined as never);
    show('missing');
    await install();
    read.mockClear();
  });

  it('reads nothing for a click that a script made, and never opens the post', async () => {
    const event = await click(0, false);
    expect(read).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('gives the files of the post to the runner', async () => {
    read.mockResolvedValue({ posts: [post(0, 2)], unread: [] } as never);
    await click(0);
    expect(run).toHaveBeenCalledExactlyOnceWith(idOf(0), buttons()[0]);
  });

  it('says "0 files" without an error, then is ready again', async () => {
    read.mockResolvedValue({ posts: [post(1, 0)], unread: [] } as never);
    await click(1);
    expect(stateOf(1)).toBe('idle');
    expect(buttons()[1]!.textContent).toContain('0 files');
    expect(run).not.toHaveBeenCalled();
  });

  it('shows an error when the post can not be read', async () => {
    read.mockResolvedValue({ posts: [], unread: [] } as never);
    await click(2);
    expect(stateOf(2)).toBe('error');
  });

  it('reads two posts at a time; the next one waits, and a second click cancels it', async () => {
    read.mockImplementation(() => new Promise(() => undefined));
    for (const at of [3, 4, 5]) await click(at);
    expect(read).toHaveBeenCalledTimes(2);
    expect(stateOf(5)).toBe('loading');
    await vi.advanceTimersByTimeAsync(2000);
    await click(5);
    expect(stateOf(5)).toBe('cancelled');
    expect(run).not.toHaveBeenCalled();
  });
});
