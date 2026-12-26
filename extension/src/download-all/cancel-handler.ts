// filepath: extension/src/download-all/cancel-handler.ts
/**
 * Download All cancellation logic.
 */

import type { GroupState } from './types';
import { GROUP_FEEDBACK_SUCCESS_MS, dirtyGroups } from './state';
import { getPrimaryButton, markGroupDirty } from './group-manager';
import { setDownloadButtonState } from '../ui/download-button/button';

// Forward declaration for circular dependency
let scheduleRefreshFn: () => void;

export function setScheduleRefresh(fn: () => void): void {
  scheduleRefreshFn = fn;
}

/**
 * Schedule a group reset after completion.
 */
export function scheduleGroupReset(group: GroupState, delayMs = GROUP_FEEDBACK_SUCCESS_MS): void {
  if (group.resetTimeoutId != null) return;
  group.resetTimeoutId = window.setTimeout(() => {
    group.resetTimeoutId = undefined;
    group.activated = false;
    group.isBusy = false;
    group.cancelPending = false;
    try {
      delete group.root.dataset.cqdGroupActive;
    } catch {
      /* ignore */
    }
    for (const file of group.files.values()) {
      file.downloaded = false;
      file.failed = false;
      file.inProgress = false;
    }
    resetGroupVisuals(group);
    
    markGroupDirty(group);
    if (scheduleRefreshFn) scheduleRefreshFn();
  }, delayMs);
}

/**
 * Reset visual state of all buttons in group.
 */
export function resetGroupVisuals(group: GroupState): void {
  for (const file of group.files.values()) {
    for (const btn of file.buttons) if (btn.isConnected) setDownloadButtonState(btn, 'idle');
  }
}

/**
 * Handle Cancel All click.
 */
export function handleCancelAllClick(group: GroupState): void {
  if (!group.activated || !group.isBusy) return;
  if (group.cancelPending) return;

  group.cancelPending = true;

  const btn = group.downloadAllBtn;
  if (btn) {
    setDownloadButtonState(btn, 'cancelled');
  }

  // Cancel all in-progress files
  for (const file of group.files.values()) {
    if (!file.inProgress) continue;
    const primary = getPrimaryButton(file);
    if (!primary) continue;

    file.inProgress = false;
    file.failed = true;

    const requestId = primary.dataset['cqdRequestId'];
    if (requestId && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      try {
        chrome.runtime.sendMessage({ type: 'CQD_CANCEL_DOWNLOAD', requestId }, () => { void chrome.runtime.lastError; });
      } catch {
        // ignore
      }
    }
    
    setDownloadButtonState(primary, 'cancelled');
  }

  markGroupDirty(group);
  if (scheduleRefreshFn) scheduleRefreshFn();

  // Reset group after delay
  if (group.resetTimeoutId != null) {
    window.clearTimeout(group.resetTimeoutId);
  }
  group.resetTimeoutId = window.setTimeout(() => {
    group.resetTimeoutId = undefined;
    group.activated = false;
    group.isBusy = false;
    group.cancelPending = false;
    try {
      delete group.root.dataset.cqdGroupActive;
    } catch {
      /* ignore */
    }
    for (const file of group.files.values()) {
      file.downloaded = false;
      file.failed = false;
      file.inProgress = false;
    }
    markGroupDirty(group);
    if (scheduleRefreshFn) scheduleRefreshFn();
  }, 1500);
}
