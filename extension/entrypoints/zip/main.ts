// filepath: extension/entrypoints/zip/main.ts
/** The hidden page that packs a zip in Chromium (chrome.offscreen). No screen. */
import { runZip, stopZip } from '../../src/adapters/zip/run-zip';
import { ZIP_PART, ZIP_REPORT, ZIP_RUN, ZIP_STOP, type ZipJob } from '../../src/contracts/zip';
import { extForMime } from '../background/url-helpers';

/** The worker can stop while the user picks a folder: keep the zip that long. */
const SAVE_DIALOG_MS = 10 * 60_000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === ZIP_STOP) stopZip(message.id);
  if (message?.type !== ZIP_RUN) return;
  sendResponse(true);
  void runZip(message.job as ZipJob, {
    extForMime,
    report: (job, progress) => void chrome.runtime.sendMessage({ type: ZIP_REPORT, id: job.id, tabId: job.tabId, progress }).catch(() => undefined),
    save: (job, url, filename) =>
      chrome.runtime
        .sendMessage({ type: ZIP_PART, url, filename })
        .catch(() => new Promise((resolve) => setTimeout(() => resolve(true), SAVE_DIALOG_MS))),
  });
});
