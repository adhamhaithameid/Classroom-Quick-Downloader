// filepath: extension/entrypoints/background/cleanup.ts
/**
 * Cleanup utilities for preventing memory leaks.
 * Handles periodic cleanup of orphaned pending downloads.
 */

import type { PendingDownload } from './types';
import {
  unregisterPending,
  unbindDownloadId,
  pendingByRequestId,
  cancelledByUs,
  recentDownloads,
  PENDING_DOWNLOAD_TTL_MS,
} from './state';

/**
 * Clean up all tracking for a completed/cancelled download.
 *
 * D11: `unregisterPending` is the one mutator — it removes the authoritative
 * entry and every index it occupies (URL buckets, download ids), so indexes
 * can no longer outlive the truth. The zero-tab flow has no windows to close:
 * every failure settles here, event-driven, never on a timer.
 */
export function cleanup(pending: PendingDownload, downloadId?: number): void {
  unregisterPending(pending);

  const effectiveDownloadId = downloadId ?? pending.currentDownloadId;
  if (effectiveDownloadId != null) {
    cancelledByUs.delete(effectiveDownloadId);
    unbindDownloadId(effectiveDownloadId);
  }
}

/** Hooks the sweep needs from the worker (injected by index.ts and tests). */
export type OrphanSweepOptions = {
  /**
   * True while the request still waits in the download queue. Waiting behind
   * a large batch is normal, so the sweep never touches a queued request.
   */
  isWaiting?: (requestId: string) => boolean;
  /**
   * Settles an expired request: cancel its transfer and tell the page. Without
   * it the sweep only drops the bookkeeping (the old behaviour).
   */
  onExpired?: (pending: PendingDownload) => void;
};

/**
 * Periodic cleanup of orphaned pending downloads to prevent memory leaks.
 *
 * Plan R3: the sweep measures silence, not age. A request is an orphan only
 * when it is out of the queue and nothing happened to it (bind, browser
 * delta, growing bytes) for PENDING_DOWNLOAD_TTL_MS. Before, the sweep used
 * the arrival time, so in a large class every item still queued after
 * 10 minutes vanished with no status, and its page button stayed loading.
 */
export function cleanupOrphanedPendingDownloads(options: OrphanSweepOptions = {}): void {
  const now = Date.now();
  const staleThreshold = now - PENDING_DOWNLOAD_TTL_MS;

  for (const pending of Array.from(pendingByRequestId.values())) {
    if (options.isWaiting?.(pending.requestId)) continue;
    const lastActivity = pending.lastActivityAt ?? pending.startTime;
    if (lastActivity >= staleThreshold) continue;
    if (options.onExpired) {
      options.onExpired(pending);
    } else {
      cleanup(pending);
    }
  }

  // Also clean recentDownloads older than TTL
  for (const [filename, timestamp] of recentDownloads.entries()) {
    if (timestamp < staleThreshold) {
      recentDownloads.delete(filename);
    }
  }

  // Clean cancelledByUs set (limit size to prevent unbounded growth)
  if (cancelledByUs.size > 100) {
    const entries = Array.from(cancelledByUs);
    entries.slice(0, entries.length - 50).forEach((id) => cancelledByUs.delete(id));
  }
}
