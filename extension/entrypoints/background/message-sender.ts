// filepath: extension/entrypoints/background/message-sender.ts
/**
 * Utilities for sending messages to content scripts.
 */

import type { PendingDownload, DownloadStatus } from './types';

/**
 * S6/G2: observer for every status the machine emits, regardless of tab
 * presence. The bridge download service registers the single listener so
 * bridge-originated downloads (no originating tab) still settle. Fires after
 * the duplicate-success guard, so 'success' is observed exactly once.
 */
export type DownloadStatusListener = (
  pending: PendingDownload,
  status: DownloadStatus,
  userMessage?: string,
  errorCode?: string,
) => void;

let downloadStatusListener: DownloadStatusListener | null = null;

export function setDownloadStatusListener(listener: DownloadStatusListener | null): void {
  downloadStatusListener = listener;
}

/**
 * Send download status update to the originating tab.
 */
export function sendStatusToTab(
  pending: PendingDownload,
  status: DownloadStatus,
  userMessage?: string,
  errorCode?: string,
  progress?: { received: number; total: number },
): void {
  // Don't send duplicate success messages
  if (pending.finalized && status === 'success') return;
  if (status === 'success') pending.finalized = true;

  // Bridge observation happens before the tabId guard: bridge-originated
  // downloads have no tab, but their requester still must be settled.
  try {
    downloadStatusListener?.(pending, status, userMessage, errorCode);
  } catch {
    // A broken observer must never break the status funnel.
  }

  postStatus(pending.tabId, pending.requestId, status, userMessage, errorCode, progress);
  // R8: buttons that joined this transfer settle with it, under their own id.
  for (const follower of pending.followers ?? []) {
    postStatus(follower.tabId, follower.requestId, status, userMessage, errorCode, progress);
  }
}

function postStatus(
  tabId: number | undefined,
  requestId: string,
  status: DownloadStatus,
  userMessage?: string,
  errorCode?: string,
  progress?: { received: number; total: number },
): void {
  if (tabId == null) return;
  try {
    chrome.tabs.sendMessage(tabId, {
      type: 'CQD_DOWNLOAD_STATUS',
      requestId,
      status,
      errorCode,
      userMessage,
      ...(progress ? { progress } : {}),
    }, () => { void chrome.runtime.lastError; });
  } catch {
    // Tab may have been closed
  }
}
