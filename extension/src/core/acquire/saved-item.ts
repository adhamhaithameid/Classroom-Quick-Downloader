// filepath: extension/src/core/acquire/saved-item.ts
/**
 * SAVED ITEM: is what the browser saved the file that was asked for?
 * Used by the job lifecycle (job.ts) on every completion.
 */

import type { DownloadJob, SavedItemFacts } from '../../contracts/download';

export function wantsHtml(job: DownloadJob): boolean {
  const ext = job.ask.ext?.toLowerCase();
  return job.ask.kind === 'html' || ext === 'html' || ext === 'htm';
}

export function looksLikeHtml(item: SavedItemFacts): boolean {
  const mime = (item.mime ?? '').toLowerCase();
  const name = (item.filename ?? '').toLowerCase();
  return mime.includes('html') || name.endsWith('.html') || name.endsWith('.htm');
}

/**
 * Fewer bytes than the server declared. A file on disk at least as large as
 * declared (a compressed response the browser decoded) is complete.
 */
export function isTruncated(item: SavedItemFacts): boolean {
  const declared = item.totalBytes ?? 0;
  if (!(declared > 0)) return false;
  if ((item.bytesReceived ?? 0) >= declared) return false;
  return !((item.fileSize ?? 0) >= declared);
}
