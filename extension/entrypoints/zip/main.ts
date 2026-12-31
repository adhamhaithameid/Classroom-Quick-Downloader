// filepath: extension/entrypoints/zip/main.ts
/** The hidden page that packs a zip in Chromium (chrome.offscreen). No screen. */
import { runZip, stopZip } from '../../src/zip/run-zip';
import { ZIP_REPORT, ZIP_RUN, ZIP_SAVE, ZIP_STOP, type ZipJob } from '../../src/contracts/zip';
import { askRuntime } from '../../src/shared/ask-runtime';

/** The worker can stop while the user picks a folder: keep the zip that long. */
const SAVE_DIALOG_MS = 10 * 60_000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === ZIP_STOP) stopZip(message.id);
  if (message?.type !== ZIP_RUN) return;
  sendResponse(true);
  void runZip(message.job as ZipJob, {
    report: (job, progress) => void askRuntime({ type: ZIP_REPORT, id: job.id, tabId: job.tabId, progress }).catch(() => undefined),
    save: (url, path) =>
      askRuntime({ type: ZIP_SAVE, url, path }).then(
        (isSaved) => isSaved === true,
        () => new Promise((resolve) => setTimeout(() => resolve(true), SAVE_DIALOG_MS)),
      ),
  });
});
