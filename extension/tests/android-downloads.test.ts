// @vitest-environment jsdom
/** The stand-in for the downloads API that Firefox for Android does not have. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAndroidDownloads, giveToPage, isAndroid, QUIET_MS } from '../entrypoints/background/android-downloads';
import { SAVE_HERE } from '../src/contracts/save-here';
import { installSaveHere } from '../src/v2/render/page/save-here';

const DRIVE = 'https://drive.usercontent.google.com/download?id=';
type Given = { name: string; blob?: Blob; url?: string };
const real = globalThis.chrome;
let given: Given[];
let answers: Record<string, () => Response | Promise<Response>>;
let tabs: Array<{ id: number; active: boolean; title?: string }>;

const file = (body: string, headers: Record<string, string> = {}) => () =>
  new Response(body, { headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment', ...headers } });

function setup() {
  const api = createAndroidDownloads(async (what) => given.push(what) > 0);
  const ends: Array<[number, string, string | undefined]> = [];
  api.onChanged.addListener(({ id, state, error }) => ends.push([id, state.current, error?.current]));
  const start = (url: string, filename = 'a.pdf'): number => {
    let id = 0;
    api.download({ url, filename }, (got) => (id = got!));
    return id;
  };
  const read = (id: number) => {
    let item: Record<string, unknown> | undefined;
    api.search({ id }, (items) => (item = items[0]));
    return item;
  };
  return { api, ends, start, read };
}

beforeEach(() => {
  vi.useFakeTimers();
  given = [];
  answers = {};
  tabs = [{ id: 1, active: false }, { id: 2, active: true, title: 'Biology 1/2 - Google Classroom' }];
  vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
    const answer = answers[url.replace(DRIVE, '')];
    if (answer) return answer();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('stop', 'AbortError'))));
  });
  vi.stubGlobal('chrome', {
    ...real,
    runtime: { ...real?.runtime, id: 'me', lastError: null },
    tabs: { query: (_q: unknown, done: (t: unknown) => void) => done(tabs) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the stand-in for the downloads API', () => {
  it('gives one file to the page as it is, with an extension from its type', async () => {
    answers.a = file('hello', { 'content-length': '5' });
    const { ends, start, read } = setup();
    const id = start(`${DRIVE}a`, 'Week 1/notes');
    await vi.advanceTimersByTimeAsync(QUIET_MS - 100);
    expect(ends).toEqual([[id, 'complete', undefined]]);
    expect(read(id)).toMatchObject({ state: 'complete', totalBytes: 5, bytesReceived: 5, fileSize: 5, mime: 'application/pdf' });
    expect(given).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(given.map((g) => g.name)).toEqual(['Week 1/notes.pdf']);
    expect(await given[0]!.blob!.text()).toBe('hello');
  });

  it('puts files that end close together into one zip, because Firefox drops a second dialog', async () => {
    Object.assign(answers, { a: file('one'), b: file('two') });
    const { start } = setup();
    start(`${DRIVE}a`);
    await vi.advanceTimersByTimeAsync(QUIET_MS - 200);
    start(`${DRIVE}b`);
    await vi.advanceTimersByTimeAsync(QUIET_MS + 100);
    expect(given).toHaveLength(1);
    expect(given[0]!.name).toBe('Biology 1 2.zip');
    const text = await given[0]!.blob!.text();
    expect(text).toContain('a.pdf');
    expect(text).toContain('a (2).pdf');
    expect(text).toContain('two');
  });

  it('never gives a web page to the user: the engine reads why', async () => {
    answers.a = () => new Response('<html>quota</html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const { ends, start, read } = setup();
    const id = start(`${DRIVE}a`);
    await vi.advanceTimersByTimeAsync(QUIET_MS * 2);
    expect(ends).toEqual([[id, 'complete', undefined]]);
    expect(read(id)!.mime).toBe('text/html');
    expect(given).toEqual([]);
  });

  it('says what went wrong', async () => {
    answers.gone = () => new Response('', { status: 404 });
    answers.busy = () => new Response('', { status: 503 });
    answers.off = () => Promise.reject(new TypeError('network'));
    const { ends, start } = setup();
    ['gone', 'busy', 'off'].forEach((name) => start(DRIVE + name));
    await vi.advanceTimersByTimeAsync(QUIET_MS * 2);
    expect(ends.map((e) => e[2]).sort()).toEqual(['NETWORK_FAILED', 'SERVER_BAD_CONTENT', 'SERVER_FAILED']);
    expect(given).toEqual([]);
  });

  it('stops a file, and forgets one that is not wanted any more', async () => {
    answers.a = file('one');
    const { api, ends, start, read } = setup();
    const slow = start(`${DRIVE}slow`);
    api.cancel(slow);
    const id = start(`${DRIVE}a`);
    await vi.advanceTimersByTimeAsync(100);
    api.erase({ id });
    await vi.advanceTimersByTimeAsync(QUIET_MS * 2);
    expect(ends[0]).toEqual([slow, 'interrupted', 'USER_CANCELED']);
    expect(ends.filter(([ended]) => ended === slow)).toHaveLength(1);
    expect(read(id)).toBeUndefined();
    expect(given).toEqual([]);
  });

  it('opens a Google Doc by its address, but only when it is alone', async () => {
    answers.a = file('one');
    const doc = 'https://docs.google.com/document/d/x/export?format=docx';
    const { ends, start } = setup();
    const alone = start(doc, 'Plan.docx');
    await vi.advanceTimersByTimeAsync(QUIET_MS * 2);
    expect(given).toEqual([{ name: 'Plan.docx', url: doc }]);
    expect(ends).toEqual([[alone, 'complete', undefined]]);
    start(`${DRIVE}a`);
    const second = start(doc, 'Plan.docx');
    await vi.advanceTimersByTimeAsync(QUIET_MS * 3);
    expect(ends).toContainEqual([second, 'interrupted', 'FILE_FAILED']);
    expect(given.map((g) => g.name)).toEqual(['Plan.docx', 'a.pdf']);
  });
});

describe('from the background to the page', () => {
  it('the tab that the user looks at saves it with a link', async () => {
    let listener!: (m: unknown, s: unknown, a: (v: unknown) => void) => unknown;
    const asked: number[] = [];
    Object.assign(chrome.runtime, { onMessage: { addListener: (l: typeof listener) => (listener = l) } });
    Object.assign(chrome.tabs, {
      sendMessage: (id: number, message: unknown, done: (v: unknown) => void) => {
        asked.push(id);
        listener(message, { id: 'me' }, done);
      },
    });
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(`${this.download} ${this.href}`);
    });
    URL.createObjectURL = () => 'blob:x';
    installSaveHere();
    expect(await giveToPage({ name: 'Folder/a.pdf', blob: new Blob(['x']) })).toBe(true);
    expect(await giveToPage({ name: 'b.docx', url: 'https://docs.google.com/x' })).toBe(true);
    expect(await giveToPage({ name: 'c', url: 'https://example.com/x' })).toBe(false);
    expect(asked).toEqual([2, 2, 2]);
    expect(clicked).toEqual(['a.pdf blob:x', 'b.docx https://docs.google.com/x']);
    expect(document.querySelector('a')).toBeNull();
    const answer = vi.fn();
    listener({ type: SAVE_HERE, name: 'd', blob: new Blob([]) }, { id: 'other' }, answer);
    expect(answer).not.toHaveBeenCalled();
    tabs = [];
    expect(await giveToPage({ name: 'a', blob: new Blob([]) })).toBe(false);
  });

  it('asks the browser once if this is Android', async () => {
    const getPlatformInfo = vi.fn((done: (info: { os: string }) => void) => done({ os: 'android' }));
    Object.assign(chrome.runtime, { getPlatformInfo });
    expect(await isAndroid()).toBe(true);
    expect(await isAndroid()).toBe(true);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
  });
});
