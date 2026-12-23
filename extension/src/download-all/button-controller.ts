// filepath: extension/src/download-all/button-controller.ts
/**
 * Download All button creation and event handling.
 */

import type { GroupState } from './types';
import { INJECTED_ATTR } from './state';
import { getPrimaryButton, markGroupDirty } from './group-manager';
import { getSingleButtonState } from './utils';
import { handleCancelAllClick, resetGroupVisuals } from './cancel-handler';
import { createDownloadButton } from '../ui/download-button/button';
import { findMenu, placeInHeader } from '../ui/download-button/header-place';
import { isPageDark } from '../../entrypoints/content/theme';

// Forward declaration for circular dependency
let scheduleRefreshFn: () => void;

export function setScheduleRefresh(fn: () => void): void {
  scheduleRefreshFn = fn;
}

/**
 * Find header container in group.
 */
export function findHeaderContainer(root: HTMLElement): HTMLElement | null {
  const n5dsp = root.querySelector<HTMLElement>('.N5dSp');
  if (n5dsp) return n5dsp;

  const internalHeader =
    root.querySelector<HTMLElement>('.JZicYb.gmNu1d') ||
    root.querySelector<HTMLElement>('.JZicYb');
  if (internalHeader) return internalHeader;

  let current: HTMLElement | null = root;
  while (
    current &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent) break;

    const headers = Array.from(
      parent.querySelectorAll<HTMLElement>(
        '.N5dSp, .JZicYb.gmNu1d, .N5dSp, .JZicYb',
      ),
    );

    let best: HTMLElement | null = null;
    for (const h of headers) {
      const rel = h.compareDocumentPosition(current);
      const isBefore = !!(rel & Node.DOCUMENT_POSITION_FOLLOWING);
      const isDisconnected = !!(rel & Node.DOCUMENT_POSITION_DISCONNECTED);

      if (isDisconnected || !isBefore) continue;

      if (!best) {
        best = h;
      } else {
        const rel2 = best.compareDocumentPosition(h);
        const hAfterBest = !!(rel2 & Node.DOCUMENT_POSITION_FOLLOWING);
        if (hAfterBest) best = h;
      }
    }
    if (best) return best;
    current = parent;
  }
  return null;
}

/**
 * Create or get the Download All button for a group.
 */
export function ensureDownloadAllButton(group: GroupState): HTMLButtonElement {
  const existing = group.downloadAllBtn;
  if (existing && existing.isConnected) return existing;

  const root = group.root;
  const headerContainer = findHeaderContainer(root);
  const targetContainer = headerContainer || root;

  const button = createDownloadButton('post', { count: group.files.size, dark: isPageDark() });
  button.setAttribute(INJECTED_ATTR, 'true');
  // Sync observer for class changes
  const syncObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.attributeName === 'class') {
        const oldClasses = m.oldValue || '';
        const wasCancelled = oldClasses.includes('cqd-all-cancelled');
        const wasSuccess = oldClasses.includes('cqd-all-success');
        const wasError = oldClasses.includes('cqd-all-error');
        
        const isCancelled = button.classList.contains('cqd-all-cancelled');
        const isSuccess = button.classList.contains('cqd-all-success');
        const isError = button.classList.contains('cqd-all-error');
        
        if ((wasCancelled || wasSuccess || wasError) && !isCancelled && !isSuccess && !isError) {
          resetGroupVisuals(group);
        }
      }
    }
  });
  syncObserver.observe(button, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });

  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    
    if (group.isBusy && group.activated && !group.cancelPending) {
      handleCancelAllClick(group);
    } else if (!group.activated || !group.isBusy) {
      handleDownloadAllClick(group);
    }
  });

  const post = root.closest('[data-stream-item-id]') ?? root;
  if (!placeInHeader(button, findMenu(targetContainer) ?? findMenu(post))) targetContainer.appendChild(button);

  group.downloadAllBtn = button;
  return button;
}

/**
 * Handle Download All click.
 */
export function handleDownloadAllClick(group: GroupState): void {
  if (group.isBusy) return;
  // After a run with failures the button says "Try again": only those files.
  const failed = [...group.files.values()].filter((file) => file.failed);
  if (group.activated && failed.length === 0) return;
  const files = group.activated ? failed : [...group.files.values()];

  group.activated = true;
  group.isBusy = true;
  try {
    group.root.dataset.cqdGroupActive = '1';
  } catch {
    /* ignore */
  }

  for (const file of files) {
    file.downloaded = false;
    file.failed = false;
    file.inProgress = false;
  }

  if (group.resetTimeoutId != null) {
    window.clearTimeout(group.resetTimeoutId);
    group.resetTimeoutId = undefined;
  }

  for (const file of files) {
    const primary = getPrimaryButton(file);
    if (!primary) continue;

    const s = getSingleButtonState(primary);
    if (s === 'idle' || s === 'error' || s === 'cancelled') {
      primary.click();
    }
  }

  markGroupDirty(group);
  if (scheduleRefreshFn) scheduleRefreshFn();
}
