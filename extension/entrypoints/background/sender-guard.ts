// filepath: extension/entrypoints/background/sender-guard.ts
/**
 * Sender checks for background messages that only the extension's own pages
 * (popup, options, diagnostics) send.
 *
 * `sender.id === chrome.runtime.id` is true for content scripts as well, and
 * content scripts run inside classroom.google.com pages. Messages that read the
 * whole download history, clear it, pause the queue or start a re-download
 * have no reason to come from a page, so they also require the sender's URL
 * to be one of this extension's own pages.
 */

/** Message types that only extension pages may send. */
export const EXTENSION_PAGE_ONLY_MESSAGES: ReadonlySet<string> = new Set([
  'CQD_QUEUE_SNAPSHOT',
  'CQD_QUEUE_PAUSE',
  'CQD_HISTORY_GET',
  'CQD_HISTORY_CLEAR',
  'CQD_HISTORY_REDOWNLOAD',
]);

/**
 * True when the message comes from one of this extension's own pages
 * (chrome-extension://<id>/… or moz-extension://<uuid>/…), never from a
 * content script in a web page.
 */
export function isExtensionPageSender(
  sender: chrome.runtime.MessageSender | undefined,
): boolean {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  let base: string;
  try {
    base = chrome.runtime.getURL?.('') ?? '';
  } catch {
    return false;
  }
  if (!base) return false;
  const url = typeof sender.url === 'string' ? sender.url : '';
  return url.startsWith(base);
}
