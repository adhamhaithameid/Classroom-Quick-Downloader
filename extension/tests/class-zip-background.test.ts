// filepath: extension/tests/class-zip-background.test.ts
/** The background side of "Download all", with and without the hidden page of Chromium. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZipJob, ZipProgress } from '../src/contracts/zip';

type Listener = (message: unknown, sender: unknown, answer: (value: unknown) => void) => boolean | void;
interface Item { id: number; state: string; mime?: string }

const ID = 'ext-id';
const page = { id: ID, url: `chrome-extension://${ID}/zip.html` };
const tab = { id: ID, url: 'https://classroom.google.com/c/1', tab: { id: 7 } };
const files = [{ url: 'https://drive.google.com/file/d/FILE_ID_LONG_ENOUGH/view', name: 'Notes.pdf', folder: 'Week 1' }];

let listeners: Listener[];
let changed: Array<(delta: { id: number; state?: unknown }) => void>;
let item: Item;
let told: ZipProgress[];
let sent: Array<Record<string, unknown>>;
let answerTo: (message: Record<string, unknown>) => unknown;
let downloads: Array<{ url: string; filename: string }>;
let docs: number;
const real = globalThis.chrome;

function install(offscreen: boolean): void {
  listeners = [];
  changed = [];
  told = [];
  sent = [];
  downloads = [];
  docs = 0;
  item = { id: 1, state: 'complete', mime: 'application/zip' };
  answerTo = () => true;
  const event = { addListener: (l: Listener) => void listeners.push(l) };
  vi.stubGlobal('chrome', {
    ...real,
    runtime: {
      ...real.runtime,
      id: ID,
      lastError: null,
      getURL: (p: string) => `chrome-extension://${ID}/${p}`,
      onMessage: event,
      sendMessage: (message: Record<string, unknown>, done?: (v: unknown) => void) => {
        sent.push(message);
        done?.(answerTo(message));
      },
    },
    tabs: { ...real.tabs, sendMessage: (_id: number, m: { progress: ZipProgress }, done: () => void) => { told.push(m.progress); done(); } },
    downloads: {
      download: (options: { url: string; filename: string }, done: (id?: number) => void) => { downloads.push(options); done(item.id); },
      search: (_q: unknown, done: (items: Item[]) => void) => done([item]),
      cancel: (_id: number, done?: () => void) => done?.(),
      erase: (_q: unknown, done?: () => void) => done?.(),
      removeFile: (_id: number, done?: () => void) => done?.(),
      onChanged: { addListener: (l: never) => void changed.push(l), removeListener: (l: never) => void changed.splice(changed.indexOf(l), 1) },
    },
    ...(offscreen ? { offscreen: { hasDocument: async () => docs > 0, createDocument: async () => void (docs += 1) } } : { offscreen: undefined }),
  });
}

/** Send a message as the browser does. Undefined: nobody answers. */
function send(message: object, sender: object): Promise<unknown> {
  return new Promise((resolve) => {
    const waits = listeners.map((l) => l(message, sender, resolve)).some((r) => r === true);
    if (!waits) queueMicrotask(() => resolve(undefined));
  });
}

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('in Chromium', () => {
  beforeEach(async () => {
    install(true);
    (await import('../entrypoints/background/class-zip')).installClassZip();
  });

  it('opens one hidden page and hands it the job, with the tab that asked', async () => {
    expect(await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Biology', files }, tab)).toBe(true);
    expect(await send({ type: 'CQD_ZIP_START', id: 'z2', title: '', files }, tab)).toBe(true);
    expect(docs).toBe(1);
    expect(sent.map((m) => [m.type, (m.job as ZipJob).title, (m.job as ZipJob).tabId])).toEqual([['CQD_ZIP_RUN', 'Biology', 7], ['CQD_ZIP_RUN', 'Google Classroom', 7]]);
  });

  it('refuses a job without files, and messages of others', async () => {
    expect(await send({ type: 'CQD_ZIP_START', id: 'z1', files: [] }, tab)).toBe(false);
    expect(await send({ type: 'CQD_ZIP_START', id: 'z1', files }, { id: 'other' })).toBeUndefined();
    expect(await send({ type: 'SOMETHING' }, tab)).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('says no when the hidden page does not answer', async () => {
    chrome.runtime.sendMessage = ((_m: unknown, done: (v?: unknown) => void) => {
      (chrome.runtime as { lastError: unknown }).lastError = { message: 'no receiver' };
      done();
      (chrome.runtime as { lastError: unknown }).lastError = null;
    }) as typeof chrome.runtime.sendMessage;
    expect(await send({ type: 'CQD_ZIP_START', id: 'z1', files }, tab)).toBe(false);
  });

  it('passes the progress on to the tab, and only from its own page', async () => {
    const report = { type: 'CQD_ZIP_REPORT', id: 'z1', tabId: 7, progress: { state: 'saved', done: 2, failed: 0, total: 2 } };
    await send(report, tab);
    expect(told).toEqual([]);
    await send(report, page);
    expect(told).toEqual([report.progress]);
  });

  it('saves a file under its path, and waits until it is on the disk', async () => {
    const { zipNameFor } = await import('../entrypoints/background/class-zip');
    item.state = 'in_progress';
    const saved = send({ type: 'CQD_ZIP_SAVE', url: 'blob:x', path: 'Biology.zip' }, page);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    expect(zipNameFor({ url: 'blob:x' })).toBe('Biology.zip');
    item.state = 'complete';
    for (const tell of [...changed]) tell({ id: 1, state: { current: 'complete' } });
    expect(await saved).toBe(true);
    expect(changed).toEqual([]);
    expect(zipNameFor({ url: 'blob:x' })).toBeUndefined();
    expect(await send({ type: 'CQD_ZIP_SAVE', url: 'blob:x', path: 'x' }, tab)).toBeUndefined();
  });

  it('does not count a web page, a failure or a refused start as saved', async () => {
    item.mime = 'text/html';
    expect(await send({ type: 'CQD_ZIP_SAVE', url: 'https://docs.google.com/x', path: 'a.docx' }, page)).toBe(false);
    item = { id: 1, state: 'interrupted' };
    expect(await send({ type: 'CQD_ZIP_SAVE', url: 'blob:y', path: 'a.zip' }, page)).toBe(false);
    chrome.downloads.download = ((_o: unknown, done: (id?: number) => void) => done(undefined)) as typeof chrome.downloads.download;
    expect(await send({ type: 'CQD_ZIP_SAVE', url: 'blob:z', path: 'a.zip' }, page)).toBe(false);
  });

  it('tells the hidden page to stop', async () => {
    await send({ type: 'CQD_ZIP_CANCEL', id: 'z1' }, tab);
    expect(sent).toEqual([{ type: 'CQD_ZIP_STOP', id: 'z1' }]);
  });
});

describe('in Firefox, without a hidden page', () => {
  let served: () => Promise<Response>;
  beforeEach(async () => {
    install(false);
    served = async () => new Response('bytes', { headers: { 'content-type': 'application/pdf' } });
    vi.stubGlobal('fetch', () => served());
    URL.createObjectURL = () => 'blob:made';
    URL.revokeObjectURL = () => undefined;
    (await import('../entrypoints/background/class-zip')).installClassZip();
  });

  it('packs the class in the background page', async () => {
    expect(await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Bio: 1', files }, tab)).toBe(true);
    await vi.waitFor(() => expect(told.at(-1)).toEqual({ state: 'saved', done: 1, failed: 0, total: 1 }));
    expect(downloads).toEqual([expect.objectContaining({ url: 'blob:made', filename: 'Bio  1.zip' })]);
  });

  it('saves a Google Doc beside the zip', async () => {
    const doc = [{ url: 'https://docs.google.com/document/d/DOC_ID_LONG_ENOUGH/edit', name: 'Essay', folder: 'Week 1' }];
    item.mime = 'application/msword';
    await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Biology', files: doc }, tab);
    await vi.waitFor(() => expect(told.at(-1)?.state).toBe('saved'));
    expect(downloads.map((d) => d.filename)).toEqual(['Biology/Week 1/Essay.docx']);
  });

  it('on Android gives the zip to the page, with a list of the Google Docs', async () => {
    const given: Array<{ type: string; name: string; blob: Blob }> = [];
    Object.assign(chrome.runtime, { getPlatformInfo: (done: (info: { os: string }) => void) => done({ os: 'android' }) });
    Object.assign(chrome.tabs, {
      query: (_q: unknown, done: (tabs: unknown[]) => void) => done([{ id: 7, active: true }]),
      sendMessage: (_id: number, m: { type: string; progress: ZipProgress; name: string; blob: Blob }, done: (v?: unknown) => void) => {
        if (m.type === 'CQD_ZIP_PROGRESS') told.push(m.progress);
        else given.push(m);
        done(true);
      },
    });
    const doc = { url: 'https://docs.google.com/document/d/DOC_ID_LONG_ENOUGH/edit', name: 'Essay' };
    await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Biology', files: [...files, doc] }, tab);
    await vi.waitFor(() => expect(told.at(-1)).toEqual({ state: 'saved', done: 1, failed: 1, total: 2 }));
    expect(downloads).toEqual([]);
    expect(given.map((g) => [g.type, g.name])).toEqual([['CQD_SAVE_HERE', 'Biology.zip']]);
    const text = await given[0]!.blob.text();
    expect(text).toContain('Week 1/Notes.pdf');
    expect(text).toMatch(/Essay: this browser can not put a Google file in a zip[^\n]*\nhttps:\/\/docs\.google\.com\/document\/d\/DOC_ID_LONG_ENOUGH\/export/);
  });

  it('says so when the browser does not save the zip', async () => {
    item = { id: 1, state: 'interrupted' };
    await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Biology', files }, tab);
    await vi.waitFor(() => expect(told.at(-1)).toEqual({ state: 'failed' }));
  });

  it('stops when the user cancels', async () => {
    const { isZipRunning } = await import('../src/zip/run-zip');
    let release = (): void => undefined;
    served = () => new Promise((resolve) => (release = () => resolve(new Response('bytes'))));
    await send({ type: 'CQD_ZIP_START', id: 'z1', title: 'Biology', files }, tab);
    expect(isZipRunning()).toBe(true);
    await send({ type: 'CQD_ZIP_CANCEL', id: 'z1' }, tab);
    release();
    await vi.waitFor(() => expect(told.at(-1)).toEqual({ state: 'cancelled' }));
    expect(downloads).toEqual([]);
    expect(isZipRunning()).toBe(false);
  });
});

it('the hidden page runs the job, asks the background to save, and hears "stop"', async () => {
  install(true);
  vi.stubGlobal('fetch', async () => new Response('bytes', { headers: { 'content-type': 'application/pdf' } }));
  URL.createObjectURL = () => 'blob:made';
  URL.revokeObjectURL = () => undefined;
  await import('../entrypoints/zip/main');
  expect(await send({ type: 'CQD_ZIP_RUN', job: { id: 'z', title: 'Biology', files } }, { id: 'other' })).toBeUndefined();
  await send({ type: 'CQD_ZIP_STOP', id: 'nothing' }, page);
  expect(await send({ type: 'CQD_ZIP_RUN', job: { id: 'z', title: 'Biology', files, tabId: 7 } }, page)).toBe(true);
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ type: 'CQD_ZIP_REPORT', tabId: 7, progress: { state: 'saved' } }));
  expect(sent).toContainEqual({ type: 'CQD_ZIP_SAVE', url: 'blob:made', path: 'Biology.zip' });
});
