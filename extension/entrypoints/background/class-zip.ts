// filepath: extension/entrypoints/background/class-zip.ts
/**
 * CLASS ZIP: the background side of "Download all". The page sends the list of
 * files. This part starts the packing, saves the archive, and tells the tab.
 */
import { runZip, stopZip, type ZipHost } from '../../src/zip/run-zip';
import { ZIP_CANCEL, ZIP_PROGRESS, ZIP_REPORT, ZIP_RUN, ZIP_SAVE, ZIP_START, ZIP_STOP, type ZipFile, type ZipJob, type ZipProgress } from '../../src/contracts/zip';
import { inFolder } from '../../src/core/name/template';
import { toSavablePath } from '../../src/core/name/sanitize';
import { askRuntime } from '../../src/shared/ask-runtime';
import { countCompletedDownload } from '../../src/history/download-stats';
import { giveToPage, isAndroid } from './android-downloads';
import { discardDownload } from './discard-download';
import { cachedSettings, settingsReady } from './name-template';
import { isExtensionPageSender } from './sender-guard';
import { bump } from '../../src/privacy/daily-bump';
import { noteSaved } from './daily';

const PAGE = 'zip.html';
const FALLBACK_TITLE = 'Google Classroom';

/** Names of our own zips, for the hook that decides the name of a download. */
const names = new Map<string, string>();
export const zipNameFor = (item: { url?: string }): string | undefined => names.get(item.url ?? '');

const hasOffscreen = (): boolean => typeof chrome.offscreen?.createDocument === 'function';

/** Save one address. True when all of it is on the disk, and it is not a web page. */
async function save(url: string, path: string): Promise<boolean> {
  const filename = toSavablePath(inFolder(cachedSettings().downloadFolder, path));
  names.set(url, filename);
  try {
    return await new Promise<boolean>((resolve) => {
      let id: number | undefined;
      const check = (): void => {
        if (id === undefined) return;
        chrome.downloads.search({ id }, ([item]) => {
          if (item?.state === 'in_progress') return;
          chrome.downloads.onChanged.removeListener(onChanged);
          const isPage = /html/i.test(item?.mime ?? '');
          if (item && isPage) discardDownload(item.id);
          resolve(item?.state === 'complete' && !isPage);
        });
      };
      const onChanged = (delta: { id: number; state?: unknown }): void => {
        if (delta.id === id && delta.state) check();
      };
      chrome.downloads.onChanged.addListener(onChanged);
      chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false }, (started) => {
        if (chrome.runtime.lastError || started === undefined) {
          chrome.downloads.onChanged.removeListener(onChanged);
          resolve(false);
          return;
        }
        id = started;
        // A small archive can be on the disk before this answer.
        check();
      });
    });
  } finally {
    names.delete(url);
  }
}

function tell(id: string, tabId: number | undefined, progress: ZipProgress): void {
  if (tabId === undefined) return;
  chrome.tabs.sendMessage(tabId, { type: ZIP_PROGRESS, id, progress }, () => void chrome.runtime.lastError);
}

async function onEnd(id: string, progress: ZipProgress): Promise<void> {
  if (progress.state === 'cancelled') bump('cancel');
  if (progress.state !== 'saved') return;
  bump('ok', progress.done);
  bump('fail', progress.failed);
  for (let n = 0; n < progress.done; n += 1) await noteSaved((await countCompletedDownload(`${id}-${n}`)).stats.lifetimeCount);
}

let opening: Promise<void> | null = null;
async function openPage(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  opening ??= chrome.offscreen
    .createDocument({
      url: PAGE,
      reasons: ['BLOBS' as chrome.offscreen.Reason],
      justification: 'Pack the files of a class into one zip.',
    })
    .finally(() => (opening = null));
  await opening;
}

const local: ZipHost = {
  report: (job, progress) => {
    tell(job.id, job.tabId, progress);
    void onEnd(job.id, progress);
  },
  save,
};

const android: ZipHost = {
  ...local,
  saveZip: (blob, name) => giveToPage({ name, blob }),
};

async function start(job: ZipJob): Promise<void> {
  if (!hasOffscreen()) {
    void runZip(job, (await isAndroid()) ? android : local);
    return;
  }
  await openPage();
  await askRuntime({ type: ZIP_RUN, job });
}

const text = (value: unknown, limit: number): string => (typeof value === 'string' ? value.slice(0, limit) : '');

/** What a page sends is data from outside: keep only what a file needs. */
export function readJob(message: Record<string, unknown>, tabId: number | undefined): ZipJob | null {
  const id = text(message.id, 80);
  const { zipFolders, googleFileFormat, filesAtOnce } = cachedSettings();
  const note = (message.note ?? {}) as Record<string, unknown>;
  const files = (Array.isArray(message.files) ? message.files : []).flatMap((raw: Record<string, unknown>): ZipFile[] => {
    const url = text(raw?.url, 4000);
    return url ? [{ url, name: text(raw.name, 500), ext: text(raw.ext, 12) || undefined, folder: (zipFolders !== 'none' && text(raw.folder, 500)) || undefined, topic: (zipFolders === 'topic' && text(raw.topic, 500)) || undefined }] : [];
  });
  if (!id || files.length === 0) return null;
  return {
    id,
    title: text(message.title, 150).trim() || FALLBACK_TITLE,
    files,
    ...(text(note.text, 1) && { note: { name: text(note.name, 80), text: text(note.text, 200_000) } }),
    asPdf: googleFileFormat === 'pdf',
    atOnce: Number(filesAtOnce) || undefined,
    tabId,
  };
}

export function installClassZip(): void {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !message) return false;
    switch (message.type) {
      case ZIP_START: {
        settingsReady()
          .then(async () => {
            const job = readJob(message, sender.tab?.id);
            if (job) await start(job);
            return !!job;
          })
          .then(sendResponse, () => sendResponse(false));
        return true;
      }
      case ZIP_CANCEL:
        stopZip(message.id);
        if (hasOffscreen()) void askRuntime({ type: ZIP_STOP, id: message.id }).catch(() => undefined);
        return false;
      case ZIP_REPORT:
        if (!isExtensionPageSender(sender)) return false;
        tell(message.id, message.tabId, message.progress);
        void onEnd(message.id, message.progress);
        return false;
      case ZIP_SAVE:
        if (!isExtensionPageSender(sender)) return false;
        void save(message.url, message.path).then(sendResponse);
        return true;
      default:
        return false;
    }
  });
}
