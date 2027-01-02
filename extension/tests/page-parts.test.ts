// filepath: extension/tests/page-parts.test.ts
/**
 * The logic of src/v2/render/page in jsdom: which tag, which state, which
 * message. Layout and color are in tests/e2e/page-features.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyClassroomTheme } from '../src/v2/render/page/classroom-theme';
import { stopClassData, syncClassData } from '../src/v2/render/page/class-data';
import * as reader from '../src/v2/render/page/class-reader';
import { installPageFeatures } from '../src/v2/render/page';
import { removePageButton, syncPageButton } from '../src/v2/render/page/page-download';
import { allRuns, cancelRun, stopScans } from '../src/v2/render/page/class-run';
import { installRunPanel, uninstallRunPanel } from '../src/v2/render/page/run-panel';
import { removeTopicButtons, syncTopicButtons } from '../src/v2/render/page/topic-download';
import { removeWorkButton, syncWorkButton } from '../src/v2/render/page/work-download';
import { setKnownFiles } from '../src/engines/known-files';
import { setPhotoZoom } from '../src/v2/render/page/photo-zoom';
import { clearMarks, isStateLoading, markPosts, readState, setWorkState } from '../src/v2/render/page/post-marks';
import { deliverBumpsTo } from '../src/privacy/daily-bump';

// These tests read the messages of a download. The daily counts are not part of them.
deliverBumpsTo(() => undefined);

const HIDDEN = '<span aria-hidden="true">Estigfend</span>';
const state = (inner: string, color = 'rgb(20, 108, 46)'): string =>
  `<span data-submission-id="2" data-render-simple-labels="true" style="color:${color}">${inner}</span>`;
const row = (id: string, date: string, body = '', open = false): string => `<li data-stream-item-id="${id}">
  <div><div role="button" aria-expanded="${open}" aria-label="Title ${id}"></div>
    <div style="border:1px solid"><div>Completed Assignment</div><i aria-hidden="true">assignment</i></div>
    <span class="title">\u202aTitle ${id}\u202c\u200f</span><div class="date">${date}</div>
    <button aria-haspopup="menu" aria-expanded="false">x</button></div>${body && `<div>${body}</div>`}</li>`;
const page = (rows: string): void => void (document.body.innerHTML = `<main><ol>${rows}</ol></main>`);
const tags = (id: string): string[] => [...document.querySelectorAll(`[data-stream-item-id="${id}"] .cqd-mark`)].map((el) => el.textContent!);
const NOW = new Date(2026, 10, 20, 10, 0);
const ALL = { due: true, states: true };
const wide = (width: number, height = 60, top = 0, left = 0): DOMRect => ({ width, height, top, left, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;

beforeEach(() => {
  Range.prototype.getBoundingClientRect = () => wide(0, 0);
  sessionStorage.clear();
});
afterEach(() => {
  clearMarks();
  stopClassData();
  removePageButton();
  removeTopicButtons();
  uninstallRunPanel();
  vi.restoreAllMocks();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

describe('post marks', () => {
  it('reads the state of an open row, and nothing while Google loads it', () => {
    page(row('a1', 'Due Nov 7', `Posted Nov 1 ${state(`<span><span>Turned in</span></span>${HIDDEN}`)}`, true) + row('a2', 'Due Nov 7', state(`${HIDDEN}<span>Loading submission details</span>`), true));
    const [a, b] = [...document.querySelectorAll('li')];
    expect(readState(a!)).toEqual({ text: 'Turned in', tone: 'good' });
    expect(isStateLoading(b!)).toBe(true);
    expect(readState(b!)).toBeNull();
    markPosts(ALL, NOW);
    expect(tags('a1')).toEqual(['Turned in']);
    expect(tags('a2')).toEqual([]);
  });

  it('ignores the numbers that a teacher sees, and a header alone', () => {
    page(row('b1', 'Due Nov 7', state(`<span>12 Turned in</span>${HIDDEN}`), true) + '<li data-stream-item-id="b2"></li>');
    expect(readState(document.querySelector('li')!)).toBeNull();
    expect(readState(document.querySelectorAll('li')[1]!)).toBeNull();
    expect(() => markPosts(ALL, NOW)).not.toThrow();
  });

  it('shows what the class reader found, stops the clock of finished work, and is not repeated', () => {
    page(row('c1', 'Due Nov 21') + row('c2', 'Due Nov 21') + row('c3', 'Due Nov 21') + row('c4', 'No due date'));
    setWorkState('c1', { text: 'Turned in', tone: 'good' });
    setWorkState('c2', { text: 'Assigned', tone: 'plain' });
    setWorkState('c3', null);
    expect(markPosts(ALL, NOW)).toBe(true);
    expect(tags('c1')).toEqual(['Turned in']);
    expect(tags('c2')[0]).toContain('Tomorrow');
    expect(tags('c3')).toHaveLength(1);
    expect(tags('c4')).toEqual([]);
    const first = document.querySelector('.cqd-marks');
    markPosts(ALL, NOW);
    expect(document.querySelector('.cqd-marks')).toBe(first);
    expect(markPosts({ due: false, states: false }, NOW)).toBe(false);
    expect(document.querySelector('.cqd-mark, [data-cqd-due]')).toBeNull();
  });

  it('shows the flags of a row as tags, also when the other tags are off', () => {
    page(row('f1', 'Edited Nov 2') + row('f2', 'Edited Nov 2') + row('f3', 'Posted Nov 2'));
    const [a, b] = [...document.querySelectorAll('li')];
    a!.insertAdjacentHTML('beforeend', '<div class="cqd-comment-badge cqd-flag"><div class="cqd-flag-icon"><svg></svg></div><span class="cqd-flag-text">3</span></div>');
    b!.insertAdjacentHTML('beforeend', `<div class="cqd-overlay-container"><div class="cqd-flag cqd-both-badge">
      <div><div class="cqd-both-icon cqd-both-icon-comment"><svg></svg></div><span class="cqd-both-value">1</span></div>
      <div><div class="cqd-both-icon cqd-both-icon-edited"><svg></svg></div><span class="cqd-both-value">\u2713</span></div></div></div>`);
    markPosts({ due: false, states: false }, NOW);
    const names = (id: string): Array<string | null> => [...document.querySelectorAll(`[data-stream-item-id="${id}"] .cqd-flag-tag`)].map((el) => el.getAttribute('aria-label'));
    expect(names('f1')).toEqual(['3 comments']);
    expect(tags('f1')).toEqual(['3']);
    expect(names('f2')).toEqual(['1 comment', 'Edited']);
    expect(names('f3')).toEqual([]);
    a!.querySelector('.cqd-flag')!.remove();
    markPosts({ due: false, states: false }, NOW);
    expect(names('f1')).toEqual([]);
  });

  it('puts the date of a post page beside it, until it passes', () => {
    document.body.innerHTML = '<main><div data-stream-item-id="d1"><h1>Essay</h1><span>Ann</span><span id="due">Due Nov 21, 11:59 PM</span></div></main>';
    markPosts(ALL, NOW);
    expect(tags('d1')).toHaveLength(1);
    document.getElementById('due')!.textContent = 'Due Nov 19';
    markPosts(ALL, NOW);
    expect(tags('d1')).toEqual([]);
  });
});

describe('classroom theme', () => {
  it('turns fixed colors, new sheets too, keeps text on pictures white, and puts all back', async () => {
    document.head.innerHTML = '<style>.a { background-color: rgb(255, 255, 255); } @media all { .b { color: rgb(0, 0, 0); } } .c { background-color: white; }</style>';
    const rule = (sheet: number, i: number): CSSStyleRule => document.styleSheets[sheet]!.cssRules[i] as CSSStyleRule;
    applyClassroomTheme('dark');
    expect(document.documentElement.getAttribute('data-cqd-theme')).toBe('dark');
    expect(rule(0, 0).style.backgroundColor).not.toBe('rgb(255, 255, 255)');
    document.head.insertAdjacentHTML('beforeend', '<style>.late { background-color: rgb(255, 255, 255); }</style>');
    const late = [...document.styleSheets].findIndex((s) => (s.cssRules[0] as CSSStyleRule).selectorText === '.late');
    await vi.waitFor(() => expect(rule(late, 0).style.backgroundColor).not.toBe('rgb(255, 255, 255)'));
    applyClassroomTheme('light');
    expect(rule(0, 0).style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(document.documentElement.hasAttribute('data-cqd-theme')).toBe(false);
  });

  it('gives way to a dark mode extension, and follows the device on "auto"', () => {
    let change = (): void => undefined;
    const media = { matches: false, addEventListener: (_: string, f: () => void) => (change = f) };
    vi.stubGlobal('matchMedia', () => media);
    applyClassroomTheme('auto');
    expect(document.documentElement.hasAttribute('data-cqd-theme')).toBe(false);
    media.matches = true;
    change();
    expect(document.documentElement.getAttribute('data-cqd-theme')).toBe('dark');
    applyClassroomTheme('light');
    document.documentElement.setAttribute('data-darkreader-scheme', 'dark');
    applyClassroomTheme('dark');
    expect(document.documentElement.hasAttribute('data-cqd-theme')).toBe(false);
    document.documentElement.removeAttribute('data-darkreader-scheme');
    applyClassroomTheme('light');
    vi.unstubAllGlobals();
  });
});

it('photo zoom opens after a rest, closes with Escape, and ignores a finger that moves by', () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<img src="https://lh3.googleusercontent.com/a-/ALV=s32-c">';
  const img = document.querySelector('img')!;
  img.getBoundingClientRect = () => wide(32, 32, 100, 100);
  document.elementsFromPoint = () => [document.body, img];
  const move = (pointerType: string, clientX = 110): void => {
    document.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX, clientY: 110 }), { pointerType }));
    vi.advanceTimersByTime(200);
  };
  const isOpen = (): boolean => document.querySelector('.cqd-photo')?.classList.contains('cqd-open') ?? false;
  setPhotoZoom(true);
  move('touch');
  expect(isOpen()).toBe(false);
  move('mouse');
  expect(isOpen()).toBe(true);
  expect(document.querySelector<HTMLImageElement>('.cqd-photo img')!.src).toContain('=s512-c');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(isOpen()).toBe(false);
  document.elementsFromPoint = () => [document.body];
  move('mouse', 300);
  expect(isOpen()).toBe(false);
  setPhotoZoom(false);
  expect(document.querySelector('.cqd-photo')).toBeNull();
});

it('photo zoom opens under a finger that holds, and keeps that touch and the next from the page', () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<img src="https://lh3.googleusercontent.com/a-/ALV=s32-c">';
  const img = document.querySelector('img')!;
  img.getBoundingClientRect = () => wide(32, 32, 100, 100);
  document.elementsFromPoint = () => [img];
  const clicked = vi.fn();
  img.addEventListener('click', clicked);
  const touch = (type: string, clientX = 110): void => void document.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY: 110 }), { pointerType: 'touch', isPrimary: true }));
  /** True: the page gets it. */
  const gets = (type: string): boolean => img.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  const isOpen = (): boolean => document.querySelector('.cqd-photo')?.classList.contains('cqd-open') ?? false;
  setPhotoZoom(true);

  // A tap, a scroll, and a touch that the browser takes over.
  for (const [end, x] of [['pointerup', 110], ['pointermove', 140], ['pointercancel', 110]] as const) {
    touch('pointerdown');
    vi.advanceTimersByTime(200);
    touch(end, x);
    vi.advanceTimersByTime(1000);
    expect(isOpen(), end).toBe(false);
  }
  expect([gets('contextmenu'), gets('click')]).toEqual([true, true]);
  expect(clicked).toHaveBeenCalledTimes(1);

  // A finger trembles a little.
  touch('pointerdown');
  touch('pointermove', 114);
  vi.advanceTimersByTime(400);
  expect(isOpen()).toBe(true);
  expect(gets('contextmenu')).toBe(false);
  touch('pointerup');
  touch('pointerleave');
  expect(gets('click')).toBe(false);
  expect(isOpen()).toBe(true);

  // The next touch only closes it. The one after that is the page's again.
  touch('pointerdown');
  expect(isOpen()).toBe(false);
  vi.advanceTimersByTime(1000);
  touch('pointerup');
  expect([isOpen(), gets('click')]).toEqual([false, false]);
  touch('pointerdown');
  touch('pointerup');
  expect(gets('click')).toBe(true);
  expect(clicked).toHaveBeenCalledTimes(2);

  // Away from a photo nothing happens.
  document.elementsFromPoint = () => [document.body];
  touch('pointerdown');
  vi.advanceTimersByTime(1000);
  expect([isOpen(), gets('contextmenu')]).toEqual([false, true]);
  setPhotoZoom(false);
});

describe('class data', () => {
  it('reads a class once, tells about it, and reads a post again after its page was open', async () => {
    vi.useFakeTimers();
    page(row('110', 'No due date') + row('111', 'No due date'));
    const read = vi.spyOn(reader, 'readClasswork').mockImplementation(async (_url, _signal, options) => {
      const posts = [{ id: '110', title: 'A', files: [], state: { text: 'Missing', tone: 'bad' as const } }];
      options!.onPosts!(posts);
      return { posts, unread: [] };
    });
    const news = vi.fn();
    const visit = async (path: string): Promise<void> => {
      syncClassData(true, news, path);
      await vi.advanceTimersByTimeAsync(2000);
    };
    await visit('/u/0/w/COURSE/t/all');
    await visit('/u/0/w/COURSE/t/all');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]![0]).toBe('/u/0/w/COURSE/t/all');
    expect(news).toHaveBeenCalled();
    markPosts(ALL, NOW);
    expect(tags('110')).toEqual(['Missing']);
    await visit(`/u/0/c/COURSE/a/${btoa('110')}/details`);
    await visit('/u/0/c/COURSE/a/%%/details');
    await visit('/u/0/w/COURSE/t/all');
    expect(read).toHaveBeenCalledTimes(2);
    expect([...read.mock.calls[1]![2]!.skip!]).toEqual([]);
  });

  it('stops when the user leaves, and does not ask again after an error', async () => {
    vi.useFakeTimers();
    page(row('210', 'No due date'));
    let signal: AbortSignal | undefined;
    const read = vi.spyOn(reader, 'readClasswork').mockImplementation((_u, s) => {
      signal = s;
      return new Promise(() => undefined);
    });
    syncClassData(true, () => undefined, '/w/TWO/t/all');
    await vi.advanceTimersByTimeAsync(2000);
    syncClassData(true, () => undefined, '/c/TWO');
    expect(signal!.aborted).toBe(true);
    read.mockRejectedValue(new Error('no frame'));
    for (let i = 0; i < 3; i += 1) {
      syncClassData(true, () => undefined, '/w/TWO/t/all');
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(read).toHaveBeenCalledTimes(2);
  });
});

/** jsdom loads no frames: put this page into each frame the reader opens. */
function serve(html: string, wake: (doc: Document) => void = () => undefined): void {
  const append = HTMLElement.prototype.append;
  vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
    append.apply(this, nodes);
    const [frame] = nodes;
    if (!(frame instanceof HTMLIFrameElement)) return;
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(frame, 'contentDocument', { value: doc });
    doc.body.innerHTML = html;
    wake(doc);
  });
}
const link = (id: string): string => `<a href="https://drive.google.com/file/d/${id}/view" aria-label="Attachment: PDF: ${id}.pdf"><div>${id}.pdf</div></a>`;

describe('class reader', () => {
  it('opens each row, waits for its files, tries a deaf row again, and gives the focus back', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<input>';
    document.querySelector('input')!.focus();
    let deaf = true;
    serve(`<ol>${row('r1', 'x')}${row('r2', 'x')}${row('r3', 'x')}${row('skip', 'x')}</ol>`, (doc) => {
      for (const li of doc.querySelectorAll('li')) {
        li.querySelector('[role="button"]')!.addEventListener('click', () => {
          const id = li.dataset.streamItemId!;
          if (id === 'r2' && deaf) return void (deaf = false);
          if (id === 'r3') return;
          li.insertAdjacentHTML('beforeend', `<div>Posted Nov 1 ${state(`${HIDDEN}<span>Loading</span>`)}</div>`);
          setTimeout(() => (li.querySelector('[data-render-simple-labels]')!.innerHTML = `<span>Graded</span>${HIDDEN}`), 300);
          setTimeout(() => li.lastElementChild!.insertAdjacentHTML('beforeend', link(`file-${id}`)), 1500);
        });
      }
    });
    const seen: string[] = [];
    const early: string[] = [];
    const reading = reader.readClasswork('/w/x/t/all', new AbortController().signal, { skip: new Set(['skip']), onPosts: (posts) => seen.push(...posts.map((p) => p.id)), onState: (id, { text }) => early.push(`${id} ${text}`) });
    await vi.advanceTimersByTimeAsync(60_000);
    const { posts, unread } = await reading;
    expect(unread).toEqual([{ id: 'r3', title: 'Title r3' }]);
    expect(posts.map((p) => [p.id, p.title, p.files.map((f) => f.name), p.state?.text])).toEqual([
      ['r1', 'Title r1', ['file-r1.pdf'], 'Graded'],
      ['r2', 'Title r2', ['file-r2.pdf'], 'Graded'],
    ]);
    expect(seen).toEqual(['r1', 'r2']);
    expect(early).toEqual(['r1 Graded', 'r2 Graded']);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('input'));
  });

  it('reads one topic, with the rows under "View more", and keeps reading while they load', async () => {
    vi.useFakeTimers();
    const box = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const done: string[] = [];
    serve(`<div role="region" data-topic-id="A"><ol>${row('a1', 'x')}</ol></div><div role="region" data-topic-id="B"><ol>${row('b1', 'x')}${row('b2', 'x')}</ol><button>View more</button></div>`, (doc) => {
      const listen = (li: HTMLElement): void =>
        li.querySelector('[role="button"]')!.addEventListener('click', () => li.insertAdjacentHTML('beforeend', `<div>Posted ${link(`file-${li.dataset.streamItemId}`)}</div>`));
      doc.querySelectorAll('li').forEach(listen);
      doc.querySelector('[data-topic-id="B"] > button')!.addEventListener('click', (event) => {
        (event.target as Element).remove();
        done.push('more');
        setTimeout(() => {
          doc.querySelector('[data-topic-id="B"] ol')!.insertAdjacentHTML('beforeend', row('b3', 'x'));
          listen(doc.querySelector('[data-stream-item-id="b3"]')!);
        }, 2000);
      });
    });
    const seen = new Set<string>();
    const reading = reader.readClasswork('/w/x/t/all', new AbortController().signal, { topic: 'B', skip: new Set(['b2']), seen, onPosts: (posts) => done.push(...posts.map((p) => p.id)) });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await reading).posts.map((p) => p.id)).toEqual(['b1', 'b3']);
    expect([...seen]).toEqual(['b1', 'b2', 'b3']);
    // The first row did not wait for the rows under the button.
    expect(done.at(-1)).toBe('b3');
    expect(done).toContain('b1');
    box.mockRestore();
  });

  /** One row that opens at once. Its files come in two parts, or never. */
  const readOneRow = (parts: Array<[number, string]>, answersAt: number[] = []): Promise<reader.ClassworkRead> => {
    vi.useFakeTimers();
    const from = Date.now();
    serve(`<ol>${row('one', 'x')}</ol>`, (doc) => {
      const answers = (): object[] => answersAt.filter((at) => Date.now() >= from + at).map((at) => ({ initiatorType: 'xmlhttprequest', responseEnd: from + at, duration: 100 }));
      Object.defineProperty(doc, 'defaultView', { value: { performance: { timeOrigin: 0, getEntriesByType: answers }, getComputedStyle } });
      const li = doc.querySelector('li')!;
      li.querySelector('[role="button"]')!.addEventListener('click', () => {
        li.insertAdjacentHTML('beforeend', '<div>Posted</div>');
        for (const [at, id] of parts) setTimeout(() => li.lastElementChild!.insertAdjacentHTML('beforeend', link(id)), at);
      });
    });
    return reader.readClasswork('/w/x/t/all', new AbortController().signal);
  };

  it('takes all files of a row, not only the first ones', async () => {
    const reading = readOneRow([[500, 'first'], [620, 'second']]);
    await vi.advanceTimersByTimeAsync(8000);
    expect((await reading).posts[0]!.files.map((f) => f.id)).toEqual(['first', 'second']);
  });

  it('waits for late files while Google still answers', async () => {
    const reading = readOneRow([[3300, 'late']], [900, 1600, 2300, 3000]);
    await vi.advanceTimersByTimeAsync(12_000);
    expect((await reading).posts[0]!.files.map((f) => f.id)).toEqual(['late']);
  });

  it('opens the page again when the connection breaks, and keeps what it has', async () => {
    vi.useFakeTimers();
    const append = HTMLElement.prototype.append;
    let frames = 0;
    vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
      append.apply(this, nodes);
      const [frame] = nodes;
      if (!(frame instanceof HTMLIFrameElement)) return;
      const doc = document.implementation.createHTMLDocument();
      Object.defineProperty(frame, 'contentDocument', { value: doc });
      frames += 1;
      if (frames === 1) return; // nothing loads
      const failed = frames === 2 ? [{ name: `${location.origin}/rpc`, initiatorType: 'xmlhttprequest', responseEnd: 0, duration: 1, responseStatus: 0 }] : [];
      Object.defineProperty(doc, 'defaultView', { value: { performance: { timeOrigin: 0, getEntriesByType: () => failed }, getComputedStyle } });
      doc.body.innerHTML = `<ol>${row('a', 'x')}${row('b', 'x')}</ol>`;
      for (const li of doc.querySelectorAll('li')) {
        li.querySelector('[role="button"]')!.addEventListener('click', () => {
          const hasFiles = li.dataset.streamItemId === 'a' || frames === 3;
          li.insertAdjacentHTML('beforeend', `<div>Posted ${hasFiles ? link(`file-${li.dataset.streamItemId}-${frames}`) : ''}</div>`);
        });
      }
    });
    const reading = reader.readClasswork('/w/x/t/all', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(90_000);
    // "b" came from the third page, because its files did not load in the second one. "a" was not read twice.
    expect((await reading).posts.map((p) => p.files[0]!.id)).toEqual(['file-a-2', 'file-b-3']);
  });

  it('says so when a page never loads', async () => {
    vi.useFakeTimers();
    serve('');
    const failed = expect(reader.readClasswork('/w/x/t/all', new AbortController().signal)).rejects.toThrow('did not load');
    await vi.advanceTimersByTimeAsync(130_000);
    await failed;
  });

  it('scrolls the stream to its end', async () => {
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = () => undefined;
    let more = 2;
    let scrolls = 0;
    serve(`<div data-stream-item-id="s0">${link('zero')}</div>`, (doc) => {
      Object.defineProperty(doc, 'scrollingElement', { value: { scrollHeight: 1, scrollTo: () => { // Up, and then down: Google hears the second one.
        if (++scrolls % 2 === 0 && more > 0) doc.body.insertAdjacentHTML('beforeend', `<div data-stream-item-id="s${more}">${link(`more-${more--}`)}</div>`); } } });
    });
    const counts: number[] = [];
    const reading = reader.readStream('/c/x', new AbortController().signal, (posts) => counts.push(posts.length));
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await reading).posts.flatMap((p) => p.files.map((f) => f.id))).toEqual(['zero', 'more-2', 'more-1']);
    expect([...new Set(counts)]).toEqual([2, 3]);
  });

  it('knows a class without posts, and stops on a cancel', async () => {
    vi.useFakeTimers();
    serve('<p></p>'.repeat(300));
    const empty = reader.readClasswork('/w/x/t/all', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await empty).toEqual({ posts: [], unread: [], isWhole: true });
    const stop = new AbortController();
    const cancelled = expect(reader.readStream('/c/x', stop.signal)).rejects.toThrow('cancelled');
    stop.abort();
    await vi.advanceTimersByTimeAsync(1000);
    await cancelled;
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('"Download all"', () => {
  const file = { id: 'F1', url: 'https://drive.google.com/file/d/F1/view', name: 'a.pdf' };
  let tell: (progress: object, id?: string) => void;
  let sent: Array<Record<string, unknown>>;
  let accept: boolean;
  const handlers = new WeakMap<Element, (event: object) => void>();
  /** The module listens once, for all runs. */
  const hears = new Set<(message: object) => void>();
  const button = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('#cqd-page-download')!;
  const click = async (): Promise<void> => {
    // jsdom can not make a click of a person: call the listener with one.
    handlers.get(button())!({ isTrusted: true, stopPropagation: () => undefined });
    await vi.advanceTimersByTimeAsync(800);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    // Each test reads its own class.
    stopScans();
    accept = true;
    sent = [];
    document.title = 'Biology - Google Classroom';
    history.replaceState(null, '', '/u/1/c/COURSE');
    document.body.innerHTML = '<main><aside><h2>Upcoming</h2></aside><section><div data-stream-item-id="p1">x</div></section></main>';
    Object.defineProperty(document.querySelector('[data-stream-item-id]')!, 'offsetWidth', { value: 700 });
    document.querySelector('[data-stream-item-id]')!.getBoundingClientRect = () => wide(700, 200, 100, 300);
    document.querySelector('aside')!.getBoundingClientRect = () => wide(200, 120, 100, 0);
    vi.mocked(chrome.storage.local.get).mockImplementation(((_k: unknown, done?: (v: object) => void) => {
      const stored = { copyrightReminderAcknowledged: true };
      done?.(stored);
      return Promise.resolve(stored);
    }) as never);
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((m: Record<string, unknown>, done?: (v: unknown) => void) => {
      sent.push(m);
      done?.(accept);
    }) as never);
    vi.spyOn(reader, 'readClasswork').mockImplementation(async (_u, _s, options) => {
      options!.onPosts!([{ id: '9', title: 'Week 1', files: [file], state: null }]);
      return { posts: [{ id: '9', title: 'Week 1', files: [file], state: null }], unread: [] };
    });
    vi.spyOn(reader, 'readStream').mockImplementation(async (_u, _s, onPosts) => {
      onPosts!([{ id: 's', title: 'Stream', files: [file], state: null }]);
      return { posts: [{ id: 's', title: 'Stream', files: [file, { ...file, id: 'F2' }], state: null }], isWhole: true };
    });
    const listen = HTMLButtonElement.prototype.addEventListener;
    vi.spyOn(HTMLButtonElement.prototype, 'addEventListener').mockImplementation(function (this: HTMLButtonElement, type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'click') {
        handlers.set(this, listener as unknown as (event: object) => void);
      }
      listen.call(this, type, listener);
    });
    syncPageButton(true);
    tell = (progress, id = String(sent.at(-1)?.id)) => {
      for (const [listener] of vi.mocked(chrome.runtime.onMessage.addListener).mock.calls) hears.add(listener as (m: object) => void);
      for (const listener of hears) listener({ type: 'CQD_ZIP_PROGRESS', id, progress });
    };
  });

  it('collects the class, follows the zip, and goes back to rest', async () => {
    button().click(); // a script on the page
    await vi.advanceTimersByTimeAsync(100);
    expect(button().dataset.state).toBe('idle');
    await click();
    expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_START', title: 'Biology', files: [{ folder: 'Week 1' }, { folder: 'Stream' }] });
    tell({ state: 'running', step: 'download', done: 1, failed: 0, total: 2, files: '+>' }, 'another run');
    expect(button().textContent).toContain('0 / 2');
    tell({ state: 'running', step: 'download', done: 1, failed: 0, total: 2, files: '+>' });
    expect(button().textContent).toContain('1 / 2');
    // Google redraws the page: the run shows on the new button.
    button().remove();
    syncPageButton(true);
    expect(button().textContent).toContain('1 / 2');
    tell({ state: 'saved', done: 2, failed: 0, total: 2 });
    expect(button().dataset.state).toBe('success');
    await vi.advanceTimersByTimeAsync(6000);
    expect(button().dataset.state).toBe('idle');
    syncPageButton(true, '/u/1/w/COURSE/t/all');
    expect(button()).toBeNull();
  });

  it('cancels, and a late message does not bring the run back', async () => {
    await click();
    const { id } = sent.at(-1)!;
    await click();
    expect(sent.at(-1)).toEqual({ type: 'CQD_ZIP_CANCEL', id });
    expect(button().dataset.state).toBe('cancelled');
    tell({ state: 'running', step: 'download', done: 1, failed: 0, total: 2, files: '+>' }, String(id));
    expect(button().dataset.state).toBe('cancelled');
    await vi.advanceTimersByTimeAsync(6000);
  });

  it.each([
    ['the zip fails', () => tell({ state: 'failed' }), 'error'],
    ['the background cancels', () => tell({ state: 'cancelled' }), 'cancelled'],
  ])('says so when %s', async (_name, happen, want) => {
    await click();
    happen();
    expect(button().dataset.state).toBe(want);
    await vi.advanceTimersByTimeAsync(6000);
  });

  it('says so when the class has no files, or nobody takes the job', async () => {
    accept = false;
    await click();
    expect(button().dataset.state).toBe('error');
    await vi.advanceTimersByTimeAsync(6000);
    vi.mocked(reader.readClasswork).mockResolvedValue({ posts: [], unread: [] });
    vi.mocked(reader.readStream).mockResolvedValue({ posts: [], isWhole: true });
    sessionStorage.clear();
    stopScans();
    sent = [];
    await click();
    expect(sent).toEqual([]);
    expect(button().dataset.state).toBe('error');
    await vi.advanceTimersByTimeAsync(6000);
  });

  describe('with the panel', () => {
    const panel = (): HTMLElement | null => document.querySelector('.cqd-run-panel');
    const part = (name: string): HTMLElement => panel()!.querySelector(`.cqd-run-panel-${name}`)!;
    const marks = (): string => [...panel()!.querySelectorAll<HTMLElement>('li')].map((li) => li.dataset.mark).join('');
    const progress = (files: string, step = 'download'): void => {
      const count = (mark: string): number => files.split(mark).length - 1;
      tell({ state: 'running', step, done: count('+'), failed: count('!'), total: files.length, files });
    };
    beforeEach(() => {
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      installRunPanel();
    });
    afterEach(async () => {
      for (const run of [...allRuns()]) cancelRun(run);
      await vi.advanceTimersByTimeAsync(6000);
      vi.unstubAllGlobals();
    });

    it('says each step, shows every file, and stays on another page', async () => {
      let answer: (read: reader.StreamRead) => void = () => undefined;
      vi.mocked(reader.readStream).mockReturnValue(new Promise((resolve) => (answer = resolve)));
      await click();
      expect(part('step').textContent).toBe('Scanning…');
      expect(part('count').textContent).toBe('1 file');
      expect(part('fold').hidden).toBe(true);
      answer({ posts: [{ id: 's', title: 'Stream', files: [{ ...file, id: 'F2', name: 'b.pdf' }], state: null }], isWhole: true });
      await vi.advanceTimersByTimeAsync(10);
      expect(part('step').textContent).toBe('Downloading…');
      expect([...panel()!.querySelectorAll('.cqd-run-panel-name')].map((el) => el.textContent)).toEqual(['a.pdf', 'b.pdf']);
      progress('+>');
      expect(marks()).toBe('+>');
      expect(panel()!.querySelectorAll('.cqd-run-panel-said')[1]!.textContent).toBe('Downloading…');
      syncPageButton(true, '/u/1/w/COURSE/t/all');
      progress('+!', 'zip');
      expect(part('step').textContent).toBe('Zipping…');
      expect(marks()).toBe('+!');
      panel()!.remove(); // Google clears the page
      tell({ state: 'saved', done: 1, failed: 1, total: 2 });
      expect(part('step').textContent).toBe('Downloaded');
      expect(part('close').getAttribute('aria-label')).toBe('Close');
      part('close').click();
      expect(panel()).toBeNull();
    });

    it('stays open with the names of the missing files until the user closes it', async () => {
      await click();
      progress('L!', 'zip');
      tell({ state: 'saved', done: 0, failed: 2, total: 2 });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(panel()!.dataset.open).toBe('true');
      expect([...panel()!.querySelectorAll('a')].map((a) => [a.textContent, a.href.includes('/file/d/F')])).toEqual([['a.pdf', true], ['a.pdf', true]]);
      part('close').click();
      expect(panel()).toBeNull();
      expect(button().dataset.state).toBe('idle');
    });

    it('puts a post that Google did not show in the list, with its title', async () => {
      vi.mocked(reader.readClasswork).mockResolvedValue({ posts: [], unread: [{ id: '77', title: 'Week 9' }] });
      await click();
      const files = sent.at(-1)!.files as Array<{ name: string; url: string }>;
      expect(files.at(-1)).toMatchObject({ name: 'Week 9' });
      expect(files.at(-1)!.url).toContain('/w/COURSE/t/all');
    });

    it('folds the list, and its cross cancels the run', async () => {
      await click();
      // Small until the user asks for the list.
      expect(panel()!.dataset.open).toBe('false');
      part('fold').click();
      expect(panel()!.dataset.open).toBe('true');
      part('fold').click();
      expect(part('fold').getAttribute('aria-expanded')).toBe('false');
      part('close').click();
      expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_CANCEL' });
      expect(panel()).toBeNull();
    });

    describe('and topics', () => {
      const topic = (id: string, name: string, rows: string): string =>
        `<div role="region" data-topic-id="${id}"><div><h2>${name}</h2><div style="display:flex"><span><button aria-expanded="true"><i>expand_less</i></button></span><button aria-haspopup="menu" aria-expanded="false"></button></div></div><div><ol>${rows}</ol></div></div>`;
      const of = (id: string): HTMLButtonElement => document.querySelector(`[data-topic-id="${id}"] .cqd-download-all-btn`)!;
      const press = async (id: string): Promise<void> => {
        handlers.get(of(id))!({ isTrusted: true, stopPropagation: () => undefined });
        await vi.advanceTimersByTimeAsync(800);
      };
      const known = (id: string, files: string[]): object => ({ id, title: `Post ${id}`, state: null, at: Date.now(), files: files.map((name) => ({ ...file, id: `${id}-${name}`, name })) });
      beforeEach(() => {
        history.replaceState(null, '', '/u/1/w/COURSE/t/all');
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
        const posts = { l1: known('l1', ['1.pdf', '2.pdf']), l2: known('l2', ['3.pdf']), e1: known('e1', []) };
        sessionStorage.setItem('cqd-class:/u/1:COURSE', JSON.stringify(posts));
        for (const [id, { files }] of Object.entries(posts) as Array<[string, { files: [] }]>) setKnownFiles(id, files);
        document.body.innerHTML = `<nav><a href="/u/1/c/COURSE"><span>Biology</span><span>Spring</span></a></nav><main>${topic('T1', 'Labs', row('l1', 'x') + row('l2', 'x'))}${topic('T2', 'Lectures', row('new', 'x'))}${topic('T3', 'Rules', row('e1', 'x'))}</main>`;
        syncTopicButtons(true);
      });

      it('counts the files, stands before the arrow, and hides on a topic without files', () => {
        expect(of('T1').textContent).toContain('Download topic');
        expect(of('T1').textContent).toContain('3 files');
        expect(of('T1').nextElementSibling!.querySelector('[aria-expanded]')).not.toBeNull();
        expect(of('T2').dataset.cqdGroupCount).toBeUndefined();
        expect(of('T3').hidden).toBe(true);
        syncTopicButtons(true);
        expect(document.querySelectorAll('.cqd-download-all-btn')).toHaveLength(3);
        syncTopicButtons(true, '/u/1/c/COURSE');
        expect(document.querySelectorAll('.cqd-download-all-btn')).toHaveLength(0);
      });

      it('a click of the page itself starts nothing', () => {
        of('T1').click();
        expect(allRuns()).toHaveLength(0);
      });

      it('a known topic needs no read, and the next topic waits in line', async () => {
        vi.mocked(reader.readClasswork).mockClear();
        await press('T1');
        expect(reader.readClasswork).not.toHaveBeenCalled();
        expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_START', title: 'Biology Spring - Labs' });
        expect((sent.at(-1)!.files as Array<{ name: string }>).map((f) => f.name)).toEqual(['1.pdf', '2.pdf', '3.pdf']);
        const { id } = sent.at(-1)!;
        await press('T2');
        expect(of('T2').textContent).toContain('Waiting…');
        expect(part('next').textContent).toBe('Waiting… Lectures');
        expect(sent.at(-1)!.id).toBe(id);
        vi.mocked(reader.readClasswork).mockImplementation(async (_u, _s, options) => {
          options!.seen!.add('9');
          const posts = [{ id: '9', title: 'Intro', files: [file], state: null }];
          options!.onPosts!(posts);
          return { posts, unread: [] };
        });
        tell({ state: 'saved', done: 3, failed: 0, total: 3 }, String(id));
        await vi.advanceTimersByTimeAsync(10);
        expect(vi.mocked(reader.readClasswork).mock.calls.at(-1)![2]!.topic).toBe('T2');
        expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_START', title: 'Biology Spring - Lectures', files: [{ folder: 'Intro' }] });
        expect(of('T1').dataset.state).toBe('success');
        expect(part('title').textContent).toBe('Biology Spring - Lectures');
      });

      it('reads a known topic again when Google hides rows under "View more"', async () => {
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
        document.querySelector('[data-topic-id="T1"] ol')!.insertAdjacentHTML('afterend', '<button>View more</button>');
        vi.mocked(reader.readClasswork).mockClear();
        await press('T1');
        expect(vi.mocked(reader.readClasswork).mock.calls[0]![2]!.topic).toBe('T1');
      });

      describe('beside the topic filter', () => {
        const filter = (choice: string): string => `<div style="display:flex"><div><div><div role="combobox" aria-haspopup="listbox"><span>Topic filter</span><span>${choice}</span></div></div></div></div>`;
        const own = (): HTMLButtonElement | null => document.querySelector('#cqd-work-download');
        const go = async (): Promise<void> => {
          handlers.get(own()!)!({ isTrusted: true, stopPropagation: () => undefined });
          await vi.advanceTimersByTimeAsync(800);
        };
        beforeEach(() => {
          vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
          document.querySelector('main')!.insertAdjacentHTML('afterbegin', filter('All topics'));
          vi.mocked(reader.readClasswork).mockClear();
          vi.mocked(reader.readStream).mockClear();
        });
        afterEach(() => removeWorkButton());

        it('saves all of Classwork, and not the Stream', async () => {
          syncWorkButton(true);
          expect(own()!.parentElement!.previousElementSibling!.querySelector('[role="combobox"]')).not.toBeNull();
          expect(own()!.textContent).toContain('Download all');
          await go();
          expect(vi.mocked(reader.readClasswork).mock.calls[0]![2]!.topic).toBeUndefined();
          expect(reader.readStream).not.toHaveBeenCalled();
          expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_START', title: 'Biology Spring' });
          expect((sent.at(-1)!.files as Array<{ name: string }>).map((f) => f.name)).toEqual(expect.arrayContaining(['1.pdf', '2.pdf', '3.pdf']));
          expect(own()!.dataset.state).toBe('loading');
          // It is its own run: the topics and the button of the Stream do not show it.
          expect(of('T1').dataset.state).toBe('idle');
        });

        it('saves the one topic that the filter shows', async () => {
          history.replaceState(null, '', `/u/1/w/COURSE/tc/${btoa('902274076172')}`);
          document.querySelector('[role="combobox"]')!.lastElementChild!.textContent = 'Tasks';
          syncWorkButton(true);
          expect(own()!.textContent).toContain('Download topic');
          await go();
          expect(vi.mocked(reader.readClasswork).mock.calls[0]![2]!.topic).toBe('902274076172');
          expect(allRuns().at(-1)).toMatchObject({ title: 'Biology Spring - Tasks', topic: { name: 'Tasks' } });
        });

        it('saves what the student turned in, with the name of the student', async () => {
          history.replaceState(null, '', '/u/1/c/COURSE/sp/STUDENT/all/default');
          const filter = document.querySelector('[role="combobox"]')!.parentElement!.parentElement!;
          const name = Object.assign(document.createElement('h2'), { textContent: 'Sam Lee' });
          const menu = Object.assign(document.createElement('nav'), { textContent: 'Not a name' });
          for (const el of [name, menu]) Object.defineProperty(el, 'offsetWidth', { value: 90 });
          filter.before(name, menu);
          syncWorkButton(true);
          await go();
          expect(vi.mocked(reader.readClasswork).mock.calls[0]![0]).toContain('/sp/STUDENT/');
          expect(allRuns().at(-1)).toMatchObject({ title: 'Biology Spring - Sam Lee', ownWork: '/u/1/c/COURSE/sp/STUDENT/all/default' });
        });

        it('follows the page: one button, a new one when the filter changes, none elsewhere', () => {
          syncWorkButton(true);
          const first = own();
          syncWorkButton(true);
          expect(own()).toBe(first);
          syncWorkButton(true, `/w/COURSE/tc/${btoa('12')}`);
          expect(own()!.dataset.cqdCovers).toBe('topic');
          for (const path of ['/u/1/c/COURSE', '/w/COURSE/tc/%%', `/w/COURSE/tc/${btoa('no number')}`, '/w/COURSE/tc/a', '/h']) {
            syncWorkButton(true);
            expect(own()).not.toBeNull();
            syncWorkButton(true, path);
            expect(own(), path).toBeNull();
          }
          syncWorkButton(true);
          syncWorkButton(false);
          expect(own()).toBeNull();
          document.querySelector('[role="combobox"]')!.remove();
          syncWorkButton(true);
          expect(own()).toBeNull();
        });
      });

      it('a run that waits can be cancelled, and nothing is sent for it', async () => {
        await press('T1');
        await press('T2');
        const before = sent.length;
        await press('T2');
        expect(sent).toHaveLength(before);
        expect(of('T2').dataset.state).toBe('cancelled');
        expect(allRuns().filter((run) => run.step === 'downloading')).toHaveLength(1);
      });
    });
  });
});

it('one place runs all page features, and takes them away', async () => {
  page(row('z1', 'Due Tomorrow'));
  const stop = await installPageFeatures();
  await vi.waitFor(() => expect(tags('z1')).toHaveLength(1));
  window.dispatchEvent(new Event('resize'));
  stop();
  expect(tags('z1')).toEqual([]);
});
