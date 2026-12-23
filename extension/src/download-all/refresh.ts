// filepath: extension/src/download-all/refresh.ts
/**
 * Download All refresh and update logic.
 */

import type { GroupState, FileEntry } from './types';
import {
  dirtyGroups,
  buttonToGroup,
  buttonToFile,
  refreshScheduled,
  setRefreshScheduled,
  MIN_FILES_FOR_DOWNLOAD_ALL,
  GROUP_FEEDBACK_SUCCESS_MS,
} from './state';
import { normalizeFileButtons, markGroupDirty } from './group-manager';
import { ensureDownloadAllButton } from './button-controller';
import { scheduleGroupReset, resetGroupVisuals } from './cancel-handler';
import { showGroup } from '../ui/download-button/group-view';

export { markGroupDirty } from './group-manager';

/**
 * While a run is active the group re-evaluates on a bounded trailing timer:
 * per-button class transitions carry no dirty signal of their own, so without
 * this the 2-3 s terminal windows (waitForSuccessReset) would go unobserved
 * and the group label would freeze mid-run. Stops on its own once the group
 * is neither busy, activated, nor inside a reset window.
 */
const TRAILING_FLUSH_MS = 250;
const trailingFlushTimers = new WeakMap<GroupState, number>();

function armTrailingFlush(group: GroupState): void {
  if (trailingFlushTimers.has(group)) return;
  const id = window.setTimeout(() => {
    trailingFlushTimers.delete(group);
    markGroupDirty(group);
    scheduleRefresh();
  }, TRAILING_FLUSH_MS);
  trailingFlushTimers.set(group, id);
}

function clearTrailingFlush(group: GroupState): void {
  const id = trailingFlushTimers.get(group);
  if (id == null) return;
  window.clearTimeout(id);
  trailingFlushTimers.delete(group);
}

/**
 * Schedule a refresh of dirty groups.
 */
export function scheduleRefresh(): void {
  if (refreshScheduled) return;
  setRefreshScheduled(true);
  requestAnimationFrame(() => {
    setRefreshScheduled(false);
    dirtyGroups.forEach(updateGroupState);
    dirtyGroups.clear();
  });
}

/**
 * Update group state and UI.
 */
export function updateGroupState(group: GroupState): void {
  if (group.downloadAllBtn && !group.downloadAllBtn.isConnected) {
    group.downloadAllBtn = null;
    group.activated = false;
  }

  for (const [key, file] of Array.from(group.files.entries())) {
    for (const btn of Array.from(file.buttons)) {
      if (!btn.isConnected) {
        file.buttons.delete(btn);
        buttonToGroup.delete(btn);
        buttonToFile.delete(btn);
      }
    }
    if (file.buttons.size === 0) {
      group.files.delete(key);
      continue;
    }
    normalizeFileButtons(file);
  }

  const totalFiles = group.files.size;

  if (totalFiles < MIN_FILES_FOR_DOWNLOAD_ALL) {
    if (group.downloadAllBtn && group.downloadAllBtn.isConnected) {
      group.downloadAllBtn.remove();
    }
    group.downloadAllBtn = null;
    group.activated = false;
    group.isBusy = false;
    clearTrailingFlush(group);
    if (group.resetTimeoutId != null) {
      window.clearTimeout(group.resetTimeoutId);
      group.resetTimeoutId = undefined;
    }
    return;
  }

  const btn = ensureDownloadAllButton(group);
  btn.dataset.cqdGroupCount = String(totalFiles);
  if (!group.activated) {
    group.isBusy = false;
    showGroup(btn, { active: false, busy: false, cancelled: false, done: 0, failed: 0, total: totalFiles });
    clearTrailingFlush(group);
    return;
  }

  let downloaded = 0;
  let failed = 0;
  let inProgress = 0;

  for (const file of group.files.values()) {
    // downloaded/failed seed from the previous pass ON PURPOSE (sticky — the
    // per-file buttons auto-reset to idle a few seconds after settling, and
    // the group must remember the outcome). inProgress is LIVE state: seeding
    // it made it sticky too — a group whose buttons left the loading state
    // could never reach allCompleted, so Download All hung forever (#537).
    let someSuccess = file.downloaded;
    let someError = file.failed;
    let someLoading = false;
    let someCancelled = false;

    for (const b of file.buttons) {
      if (!b.isConnected) continue;
      const cls = b.classList;
      const ds = b.dataset;
      const isLoading = cls.contains('cqd-loading') || cls.contains('cqd-trying');
      const isSuccess = cls.contains('cqd-success') || ds.cqdAllDone === 'true';
      const isError = cls.contains('cqd-error');
      const isCancelled = cls.contains('cqd-cancelled') || cls.contains('cqd-cancel');

      if (isLoading) someLoading = true;
      if (isSuccess) someSuccess = true;
      if (isError) someError = true;
      if (isCancelled) someCancelled = true;
    }

    file.downloaded = someSuccess;
    file.inProgress = someLoading && !someCancelled;
    file.failed = !file.downloaded && (someError || someCancelled);

    if (file.downloaded) downloaded++;
    else if (file.inProgress) inProgress++;
    else if (file.failed) failed++;
  }

  group.isBusy = inProgress > 0;

  if (group.isBusy && group.resetTimeoutId != null) {
    window.clearTimeout(group.resetTimeoutId);
    group.resetTimeoutId = undefined;
  }

  const allCompleted = downloaded + failed === totalFiles && inProgress === 0 && totalFiles > 0;

  showGroup(btn, {
    active: true,
    busy: group.isBusy,
    cancelled: !!group.cancelPending,
    done: downloaded,
    failed,
    total: totalFiles,
  });
  if (group.cancelPending ? inProgress === 0 : allCompleted) {
    // Failures stay long enough to read them and to click "Try again".
    scheduleGroupReset(group, failed > 0 && !group.cancelPending ? 10_000 : undefined);
  }

  if (group.isBusy || group.activated || group.resetTimeoutId != null) {
    armTrailingFlush(group);
  } else {
    clearTrailingFlush(group);
  }
}
