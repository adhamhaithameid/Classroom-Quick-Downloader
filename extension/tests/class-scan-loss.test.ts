/**
 * A scan never loses a file without a word. Each case is a way that a class loads
 * on the real page, or did in a measurement (December 2026 and January 2027).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as reader from '../src/v2/render/page/class-reader';

const link = (id: string): string => `<a href="https://drive.google.com/file/d/${id}/view" aria-label="Attachment: PDF: ${id}.pdf"><div>${id}.pdf</div></a>`;
const post = (n: number): string => `<div data-stream-item-id="${n}">${link(`f${n}`)}</div>`;
const FILLER = '<i></i>'.repeat(250);

let hidden = false;
const setHidden = (value: boolean): void => {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
};

interface Load {
  total: number;
  /** The first posts, in ms after the page. */
  first?: number;
  /** The time of one answer. */
  answer: number;
  /** The posts are drawn this long after the spinner goes off. */
  draw?: number;
  spinner?: boolean;
  never?: boolean;
  /** One earlier answer of Google, as the frame sees it: when it came, how long it took, its status. */
  earlier?: { at: number; duration: number; status: number };
}

/** A Stream frame: ten posts for each scroll to the end. A tab behind gets no scroll event. */
function serveStream({ total, first = 0, answer, draw = 0, spinner = true, never = false, earlier }: Load): void {
  const append = HTMLElement.prototype.append;
  vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
    append.apply(this, nodes);
    const [frame] = nodes;
    if (!(frame instanceof HTMLIFrameElement)) return;
    const doc = document.implementation.createHTMLDocument();
    Object.defineProperty(frame, 'contentDocument', { value: doc });
    doc.body.innerHTML = FILLER;
    if (earlier) {
      const entries: object[] = [];
      setTimeout(() => entries.push({ initiatorType: 'xmlhttprequest', name: `${location.origin}/x`, responseEnd: earlier.at, duration: earlier.duration, responseStatus: earlier.status }), earlier.at);
      const performance = { timeOrigin: Date.now(), getEntriesByType: () => entries, setResourceTimingBufferSize: () => undefined };
      Object.defineProperty(doc, 'defaultView', { value: { performance, innerHeight: 900 } });
    }
    let have = 0;
    let busy = false;
    const more = (): void => {
      const next = Math.min(10, total - have);
      doc.body.insertAdjacentHTML('beforeend', Array.from({ length: next }, (_, i) => post(have + i)).join(''));
      have += next;
    };
    if (first) setTimeout(more, first);
    else more();
    Object.defineProperty(doc, 'scrollingElement', {
      value: {
        scrollHeight: 1000,
        scrollTo: (_x: number, y: number) => {
          if (y !== 1000 || busy || hidden || have >= total || have === 0) return;
          busy = true;
          if (spinner) doc.body.insertAdjacentHTML('afterbegin', '<div role="progressbar"></div>');
          if (never) return;
          setTimeout(() => {
            doc.querySelector('[role="progressbar"]')?.remove();
            setTimeout(() => {
              more();
              busy = false;
            }, draw);
          }, answer);
        },
      },
    });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  document.body.innerHTML = '';
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('role') === 'progressbar' ? 32 : 0;
  });
});
afterEach(() => {
  setHidden(false);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The number of files, and whether the reader calls the list whole. */
async function scan(ms = 200_000, during?: () => Promise<void>): Promise<{ files: number; isWhole: boolean | undefined; done: boolean }> {
  let result: unknown;
  void reader.readStream('/c/x', new AbortController().signal).then((read) => (result = read));
  await during?.();
  await vi.advanceTimersByTimeAsync(ms);
  const posts = (Array.isArray(result) ? result : ((result as reader.StreamRead | undefined)?.posts ?? [])) as reader.ReadPost[];
  return { files: posts.flatMap((p) => p.files).length, isWhole: (result as reader.StreamRead | undefined)?.isWhole, done: !!result };
}

describe('the Stream is read to its end', () => {
  it.each([660, 930, 1060])('posts drawn %i ms after the spinner goes off', async (draw) => {
    serveStream({ total: 53, answer: 400, draw });
    expect(await scan()).toMatchObject({ files: 53, isWhole: true });
  });

  it('a first answer after 2.5 s', async () => {
    serveStream({ total: 30, first: 2500, answer: 400 });
    expect(await scan()).toMatchObject({ files: 30, isWhole: true });
  });

  it.each([true, false])('answers of 4 s (with the spinner: %s)', async (spinner) => {
    serveStream({ total: 30, answer: 4000, spinner });
    expect(await scan()).toMatchObject({ files: 30, isWhole: true });
  });

  it('a first post after 7 s, on a slow line, is not an empty class', async () => {
    serveStream({ total: 10, first: 7000, answer: 400, earlier: { at: 4000, duration: 4000, status: 200 } });
    expect(await scan()).toMatchObject({ files: 10, isWhole: true });
  });

  it('a failed answer and no post is not an empty class', async () => {
    serveStream({ total: 10, first: 300_000, answer: 400, earlier: { at: 1000, duration: 900, status: 0 } });
    let failed: unknown;
    void reader.readStream('/c/x', new AbortController().signal).catch((error: unknown) => (failed = error));
    await vi.advanceTimersByTimeAsync(200_000);
    expect(String(failed)).toContain('did not load');
  });

  it('keeps each post with its id', async () => {
    serveStream({ total: 12, answer: 100 });
    let read: reader.StreamRead | undefined;
    void reader.readStream('/c/x', new AbortController().signal).then((r) => (read = r));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read!.posts.map((p) => [p.id, p.files.map((f) => f.id)]).slice(0, 2)).toEqual([['0', ['f0']], ['1', ['f1']]]);
    expect(read!.posts).toHaveLength(12);
  });

  it('a spinner that never ends: not complete, after a long time without news', async () => {
    serveStream({ total: 30, answer: 0, never: true });
    expect(await scan(90_000)).toMatchObject({ files: 10, isWhole: false });
  });

  it('a tab that goes behind after 3 s waits, and goes on in front', async () => {
    serveStream({ total: 60, answer: 900 });
    const behind = async (): Promise<void> => {
      await vi.advanceTimersByTimeAsync(3000);
      setHidden(true);
      await vi.advanceTimersByTimeAsync(300_000);
      setHidden(false);
    };
    expect(await scan(200_000, behind)).toMatchObject({ files: 60, isWhole: true });
  });

  it('a tab that is behind from the start says nothing until it is in front', async () => {
    setHidden(true);
    serveStream({ total: 40, answer: 400 });
    let read: unknown;
    void reader.readStream('/c/x', new AbortController().signal).then(
      (r) => (read = r),
      (error: unknown) => (read = error),
    );
    await vi.advanceTimersByTimeAsync(400_000);
    expect(read).toBeUndefined();
    setHidden(false);
    await vi.advanceTimersByTimeAsync(100_000);
    expect((read as reader.StreamRead).posts).toHaveLength(40);
  });
});

describe('"View more" of Classwork', () => {
  const row = (id: string): string => `<li data-stream-item-id="${id}"><div role="button" aria-expanded="false" aria-label="${id}"></div></li>`;
  const serveWork = (answer: number | null): void => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    // jsdom draws nothing.
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    const append = HTMLElement.prototype.append;
    vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
      append.apply(this, nodes);
      const [frame] = nodes;
      if (!(frame instanceof HTMLIFrameElement)) return;
      const doc = document.implementation.createHTMLDocument();
      Object.defineProperty(frame, 'contentDocument', { value: doc });
      doc.body.innerHTML = `<ol>${row('a')}</ol><button>View more</button>`;
      const listen = (li: Element): void => li.querySelector('[role="button"]')!.addEventListener('click', () => li.insertAdjacentHTML('beforeend', `<div>Posted ${link(`file-${encodeURIComponent(li.getAttribute('data-stream-item-id') ?? '')}`)}</div>`));
      listen(doc.querySelector('li')!);
      doc.querySelector('button')!.addEventListener('click', (event) => {
        if (answer === null) return;
        const button = event.target as Element;
        setTimeout(() => {
          button.remove();
          doc.querySelector('ol')!.insertAdjacentHTML('beforeend', row('b'));
          listen(doc.querySelector('[data-stream-item-id="b"]')!);
        }, answer);
      });
    });
  };
  const read = async (): Promise<reader.ClassworkRead> => {
    const reading = reader.readClasswork('/w/x/t/all', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(200_000);
    return reading;
  };

  it('waits for an answer over 4 s', async () => {
    serveWork(9000);
    expect((await read()).posts.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('says not complete when the answer never comes', async () => {
    serveWork(null);
    const result = await read();
    expect(result.posts.map((p) => p.id)).toEqual(['a']);
    expect(result.isWhole).toBe(false);
  });
});

describe('a row of Classwork that still loads its state', () => {
  const STATE = '<span data-submission-id="2" data-render-simple-labels="true"><span aria-hidden="true">Estigfend</span></span>';
  /** The files of the row come `ms` after the click. Until then Google shows "Loading submission details". */
  const read = async (ms: number): Promise<reader.ClassworkRead> => {
    const append = HTMLElement.prototype.append;
    vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (this: HTMLElement, ...nodes) {
      append.apply(this, nodes);
      const [frame] = nodes;
      if (!(frame instanceof HTMLIFrameElement)) return;
      const doc = document.implementation.createHTMLDocument();
      Object.defineProperty(frame, 'contentDocument', { value: doc });
      doc.body.innerHTML = '<ol><li data-stream-item-id="a"><div role="button" aria-expanded="false" aria-label="a"></div></li></ol>';
      const li = doc.querySelector('li')!;
      li.querySelector('[role="button"]')!.addEventListener('click', () => {
        li.insertAdjacentHTML('beforeend', `<div>Posted ${STATE}</div>`);
        setTimeout(() => {
          li.querySelector('[aria-hidden="true"]')!.remove();
          li.insertAdjacentHTML('beforeend', `<div>${link('file-a')}</div>`);
        }, ms);
      });
    });
    const reading = reader.readClasswork('/w/x/t/all', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(200_000);
    return reading;
  };

  it('keeps the files that come after 11 s', async () => {
    const result = await read(11_000);
    expect(result.posts.flatMap((p) => p.files)).toHaveLength(1);
    expect(result.isWhole).toBe(true);
  });

  it.each([13_000, 16_000])('is not a row without files after %i ms', async (ms) => {
    const result = await read(ms);
    expect([result.posts, result.unread.map((p) => p.id), result.isWhole]).toEqual([[], ['a'], false]);
  });
});
