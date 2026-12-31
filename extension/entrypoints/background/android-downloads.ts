// filepath: extension/entrypoints/background/android-downloads.ts
/**
 * ANDROID DOWNLOADS: Firefox for Android has the downloads API in name only.
 * `download` never answers and `search` is "Not implemented" (Firefox 162).
 * This is the part of that API that the download engine uses, made of a fetch
 * here and a link in the page (src/v2/render/page/save-here.ts).
 *
 * Firefox shows one save dialog at a time and drops every other one without a
 * word. So files that end close together go to the page as one zip.
 */
import type { DownloadsApiLike } from '../../src/adapters/download/browser-save';
import { SAVE_HERE, type SaveHere } from '../../src/contracts/save-here';
import { withResponseExtension } from '../../src/core/name/final-name';
import { extForMime } from '../../src/core/name/mime-ext';
import { toPortableFileName } from '../../src/core/name/sanitize';
import { uniquePath } from '../../src/core/zip/zip';
import { reportProblem } from '../../src/problems/report-problem';
import { readBody, zipOf, type ZipContent } from '../../src/zip/pack-files';

/** The files of "Download post" start 150 ms apart (core/acquire/schedule.ts): wait longer than that for the next one. */
export const QUIET_MS = 600;
const CLASSROOM = 'https://classroom.google.com/*';
const DOCS = 'https://docs.google.com/';
const FALLBACK_TITLE = 'Google Classroom';

interface Item extends Record<string, unknown> {
  id: number;
  url: string;
  filename: string;
  state: 'in_progress' | 'complete' | 'interrupted';
}
type Delta = { id: number; state: { current: string }; error?: { current: string } };

export interface AndroidDownloads extends DownloadsApiLike {
  onChanged: { addListener(listener: (delta: Delta) => void): void };
}

let answer: Promise<boolean> | null = null;
export function isAndroid(): Promise<boolean> {
  answer ??= new Promise((resolve) => {
    try {
      chrome.runtime.getPlatformInfo((info) => {
        void chrome.runtime.lastError;
        resolve(info?.os === 'android');
      });
    } catch {
      resolve(false);
    }
  });
  return answer;
}

const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The Classroom tab that the user looks at, or else any Classroom tab. */
function findTab(): Promise<chrome.tabs.Tab | undefined> {
  return new Promise((resolve) => {
    chrome.tabs.query({ url: CLASSROOM }, (tabs) => {
      void chrome.runtime.lastError;
      resolve(tabs?.find((tab) => tab.active) ?? tabs?.[0]);
    });
  });
}

/** Let the page save it. True when the page took it: the user still says yes or no to Firefox. */
export async function giveToPage(what: Omit<SaveHere, 'type'>): Promise<boolean> {
  const tab = await findTab();
  if (tab?.id === undefined) return false;
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tab.id!, { type: SAVE_HERE, ...what, name: lastPart(what.name) }, (took) => {
      resolve(!chrome.runtime.lastError && took === true);
    });
  });
}

export function createAndroidDownloads(give = giveToPage): AndroidDownloads {
  const items = new Map<number, Item>();
  const stops = new Map<number, AbortController>();
  /** Fetched, and not yet with the page. */
  const ready = new Map<number, ZipContent>();
  const listeners: Array<(delta: Delta) => void> = [];
  let last = 0;
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const end = (item: Item, state: 'complete' | 'interrupted', error?: string): void => {
    if (item.state !== 'in_progress') return;
    item.state = state;
    item.error = error;
    for (const listener of listeners) listener({ id: item.id, state: { current: state }, ...(error && { error: { current: error } }) });
  };

  /** Give everything that is ready to the page, as one file. */
  const handOver = async (): Promise<void> => {
    if (stops.size > 0 || ready.size === 0) return;
    const files = [...ready.values()];
    ready.clear();
    let took: boolean;
    if (files.length === 1) {
      took = await give({ name: files[0]!.path, blob: files[0]!.blob });
    } else {
      const used = new Set<string>();
      const title = (await findTab())?.title ?? '';
      const cut = title.lastIndexOf(' - ');
      const name = toPortableFileName((cut > 0 ? title.slice(0, cut) : FALLBACK_TITLE).replace(/[/\\:]/g, ' '));
      took = await give({ name: `${name}.zip`, blob: zipOf(files.map((file) => ({ ...file, path: uniquePath(file.path, used) }))) });
    }
    if (!took) reportProblem('android.save', new Error('no page took the file'));
  };
  const soon = (): void => {
    clearTimeout(quiet);
    quiet = setTimeout(() => void handOver(), QUIET_MS);
  };

  /** Only the browser may read an export of Google Docs, and it can save one only while nothing else is saved. */
  const openExport = async (item: Item): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    if (item.state !== 'in_progress') return;
    const isAlone = stops.size <= 1 && ready.size === 0;
    const took = isAlone && (await give({ name: item.filename, url: item.url }));
    end(item, took ? 'complete' : 'interrupted', took ? undefined : 'FILE_FAILED');
  };

  const run = async (item: Item, stop: AbortController): Promise<void> => {
    try {
      if (item.url.startsWith(DOCS)) {
        await openExport(item);
        return;
      }
      const response = await fetch(item.url, { credentials: 'include', signal: stop.signal });
      item.mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      const isAttachment = /attachment/i.test(response.headers.get('content-disposition') ?? '');
      const isPage = !isAttachment && String(item.mime).includes('html');
      if (!response.ok && !isPage) {
        end(item, 'interrupted', response.status === 404 ? 'SERVER_BAD_CONTENT' : 'SERVER_FAILED');
        return;
      }
      const length = Number(response.headers.get('content-length'));
      if (length > 0 && !response.headers.get('content-encoding')) item.totalBytes = length;
      const { blob, crc } = await readBody(response, (bytes) => {
        item.bytesReceived = ((item.bytesReceived as number | undefined) ?? 0) + bytes;
      });
      item.fileSize = blob.size;
      // A page is not the file: the engine reads it and tries again.
      if (!isPage) ready.set(item.id, { path: withResponseExtension(item.filename, extForMime(String(item.mime))), blob, crc });
      end(item, 'complete');
    } catch {
      end(item, 'interrupted', stop.signal.aborted ? 'USER_CANCELED' : 'NETWORK_FAILED');
    } finally {
      stops.delete(item.id);
      soon();
    }
  };

  const drop = (id: number): void => {
    ready.delete(id);
    stops.get(id)?.abort();
  };

  return {
    onChanged: { addListener: (listener) => void listeners.push(listener) },
    download({ url, filename }, callback) {
      const item: Item = { id: (last += 1), url: String(url), filename: String(filename), state: 'in_progress', byExtensionId: chrome.runtime.id };
      const stop = new AbortController();
      items.set(item.id, item);
      stops.set(item.id, stop);
      clearTimeout(quiet);
      callback(item.id);
      void run(item, stop);
    },
    search({ id }, callback) {
      const item = items.get(Number(id));
      callback(item ? [{ ...item }] : []);
    },
    cancel(id, callback) {
      drop(id);
      const item = items.get(id);
      if (item) end(item, 'interrupted', 'USER_CANCELED');
      callback?.();
    },
    erase({ id }, callback) {
      drop(id);
      items.delete(id);
      callback?.();
    },
  };
}
