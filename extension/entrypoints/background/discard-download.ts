// filepath: extension/entrypoints/background/discard-download.ts
/**
 * Plan R10: stop a browser download we no longer want AND remove its row
 * from the browser's download list. A bare cancel leaves a "Canceled" row
 * behind, so the 10-account sweep and every stray kill used to fill the
 * user's download list with junk. Erase only drops the list entry; a
 * cancelled download has no finished file on disk to keep or delete.
 */
export function discardDownload(downloadId: number, after?: () => void): void {
  try {
    chrome.downloads.cancel(downloadId, () => {
      void chrome.runtime.lastError;
      try {
        chrome.downloads.erase({ id: downloadId }, () => {
          void chrome.runtime.lastError;
        });
      } catch {
        // The list entry is already gone.
      }
      after?.();
    });
  } catch {
    // The download is already gone.
    after?.();
  }
}
