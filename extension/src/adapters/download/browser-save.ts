// filepath: extension/src/adapters/download/browser-save.ts
/**
 * ============================================================================
 * BROWSER SAVE — the SavePort over the downloads API, one per browser family
 * ============================================================================
 *
 * New download engine, the only file that calls downloads.download for it.
 * Both families get the final name up front, so the file is named the same
 * way everywhere. What differs is small and decided by feature tests, never
 * by the user-agent string (the old IS_FIREFOX regex sent Zen and any other
 * Gecko browser down whichever branch the regex guessed):
 *
 *   Chromium (Chrome, Edge, Brave…)
 *     - has onDeterminingFilename: the engine's hook there may still add an
 *       extension from the response type (DownloadEngine.nameFor, called from
 *       the onDeterminingFilename listener in background/index.ts).
 *   Gecko (Firefox, Zen, LibreWolf…)
 *     - no onDeterminingFilename and Content-Disposition is ignored for
 *       extension downloads (Mozilla bug 1896297): the up-front name is all
 *       there is, which is why the namer always knows the extension;
 *     - cookieStoreId: a download from a container or Zen workspace tab
 *       uses that container's cookies, so the right Google account answers.
 *       Sent only when the caller allows it (needs the cookies permission).
 *
 * A start whose callback never comes resolves as a timeout after
 * START_CALL_TIMEOUT_MS; if the browser starts it later, the stray is
 * cancelled and erased so nothing downloads unobserved.
 */

import type {
  RefusalReason,
  SaveCapabilities,
  SavedItemFacts,
  SavePort,
  SaveRequest,
  SaveStartResult,
} from '../../contracts/download';

export const START_CALL_TIMEOUT_MS = 15_000;
/** The cookie store of a normal (non-container) Firefox tab. */
export const DEFAULT_COOKIE_STORE = 'firefox-default';

/** The slice of the downloads API this adapter uses (chrome.* callback style). */
export interface DownloadsApiLike {
  download(options: Record<string, unknown>, callback: (id?: number) => void): void;
  search(query: Record<string, unknown>, callback: (items: Array<Record<string, unknown>>) => void): void;
  cancel(id: number, callback?: () => void): void;
  erase(query: { id: number }, callback?: () => void): void;
  removeFile?(id: number, callback?: () => void): void;
  resume?(id: number, callback?: () => void): void;
  onDeterminingFilename?: unknown;
}

export interface RuntimeLike {
  readonly id?: string;
  readonly lastError?: unknown;
}

export interface BrowserSaveOptions {
  downloads: DownloadsApiLike;
  runtime: RuntimeLike;
  /**
   * Send cookieStoreId with starts (Gecko, cookies permission granted). A
   * function is read at each start, so a later grant takes effect at once.
   */
  useContainers: boolean | (() => boolean);
}

/**
 * Feature test for the Chromium naming hook. Shared by the probe and the
 * listener registration in background/index.ts, so both agree.
 */
export function hasDeterminingFilename(downloads: { onDeterminingFilename?: unknown } | undefined): boolean {
  const event = downloads?.onDeterminingFilename as { addListener?: unknown } | null | undefined;
  return typeof event?.addListener === 'function';
}

/** Probe the running browser once. */
export function probeCapabilities(downloads: DownloadsApiLike, useContainers: boolean): SaveCapabilities {
  const determiningFilename = hasDeterminingFilename(downloads);
  return {
    determiningFilename,
    // Only Gecko downloads take a cookieStoreId; Chromium rejects the key.
    containers: useContainers && !determiningFilename,
    resume: typeof downloads.resume === 'function',
  };
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** First match wins. Chromium: downloads_api.cc and its interrupt reasons. Firefox: ext-downloads.js. */
const REFUSALS: ReadonlyArray<readonly [RegExp, RefusalReason]> = [
  [/file ?name/i, 'NAME'],
  [/\burl\b/i, 'URL'],
  [/^USER_/, 'CANCELED'],
  [/^NETWORK_/, 'NETWORK'],
  [/^SERVER_/, 'SERVER'],
  [/^FILE_/, 'FILE'],
];

function refusalOf(error: unknown): RefusalReason | undefined {
  if (!error) return undefined;
  const message = String((error as { message?: unknown }).message ?? '');
  return REFUSALS.find(([words]) => words.test(message))?.[1] ?? 'OTHER';
}

export function createBrowserSave(options: BrowserSaveOptions): SavePort {
  const { downloads, runtime } = options;
  const { useContainers } = options;
  const wantsContainers = typeof useContainers === 'function' ? useContainers : () => useContainers;
  const probed = probeCapabilities(downloads, true);
  const capabilities: SaveCapabilities = {
    determiningFilename: probed.determiningFilename,
    resume: probed.resume,
    get containers() {
      return probed.containers && wantsContainers();
    },
  };
  const clearError = (): void => {
    void runtime.lastError;
  };

  const discard = (downloadId: number): Promise<void> =>
    new Promise((resolve) => {
      try {
        downloads.cancel(downloadId, () => {
          clearError();
          const erase = (): void =>
            downloads.erase({ id: downloadId }, () => {
              clearError();
              resolve();
            });
          // A finished page body stays on disk unless removed (#878).
          if (typeof downloads.removeFile === 'function') {
            downloads.removeFile(downloadId, () => {
              clearError();
              erase();
            });
          } else {
            erase();
          }
        });
      } catch {
        resolve();
      }
    });

  const start = (request: SaveRequest): Promise<SaveStartResult> =>
    new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        resolve({ ok: false, reason: 'timeout' });
      }, START_CALL_TIMEOUT_MS);

      const params: Record<string, unknown> = {
        url: request.url,
        ...(request.filename ? { filename: request.filename } : {}),
        saveAs: false,
        conflictAction: 'uniquify',
      };
      if (
        capabilities.containers &&
        request.cookieStoreId &&
        request.cookieStoreId !== DEFAULT_COOKIE_STORE
      ) {
        params.cookieStoreId = request.cookieStoreId;
      }

      try {
        downloads.download(params, (id) => {
          const why = refusalOf(runtime.lastError);
          if (settled) {
            if (typeof id === 'number') void discard(id);
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(why || typeof id !== 'number' ? { ok: false, reason: 'refused', why } : { ok: true, downloadId: id });
        });
      } catch (error) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ ok: false, reason: 'refused', why: refusalOf(error) });
        }
      }
    });

  const read = (downloadId: number): Promise<SavedItemFacts | null> =>
    new Promise((resolve) => {
      try {
        downloads.search({ id: downloadId }, (items) => {
          clearError();
          const item = items?.[0];
          if (!item) {
            resolve(null);
            return;
          }
          const state = str(item.state);
          resolve({
            downloadId,
            state: state === 'complete' || state === 'interrupted' ? state : 'in_progress',
            mime: str(item.mime),
            filename: str(item.filename),
            totalBytes: num(item.totalBytes),
            bytesReceived: num(item.bytesReceived),
            fileSize: num(item.fileSize),
            error: str(item.error),
            canResume: item.canResume === true,
          });
        });
      } catch {
        resolve(null);
      }
    });

  const resume = (downloadId: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (typeof downloads.resume !== 'function') {
        resolve(false);
        return;
      }
      try {
        downloads.resume(downloadId, () => {
          const failed = !!runtime.lastError;
          clearError();
          resolve(!failed);
        });
      } catch {
        resolve(false);
      }
    });

  const findStarted = (url: string, since: number): Promise<number | undefined> =>
    new Promise((resolve) => {
      try {
        downloads.search({ url, startedAfter: new Date(since).toISOString() }, (items) => {
          clearError();
          // Another extension, or the user, may have downloaded the same URL.
          const ours = items?.find((item) => typeof item.id === 'number' && item.byExtensionId === runtime.id);
          resolve(ours?.id as number | undefined);
        });
      } catch {
        resolve(undefined);
      }
    });

  return { capabilities, start, read, discard, resume, findStarted };
}
