/**
 * The local counts of this browser, for the popup. Nothing here is sent.
 */

import type { LocalStats } from './types';
import { STORAGE_KEYS } from './constants';

// --- Core Storage Helpers ---

export async function storageGet(key: string): Promise<any> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([key], (result) => {
        if (chrome.runtime?.lastError) {
          console.warn('[CQD Analytics] storageGet failed:', chrome.runtime.lastError.message);
          resolve(undefined);
          return;
        }
        resolve(result?.[key]);
      });
    } catch {
      resolve(undefined);
    }
  });
}

export async function storageSet(items: Record<string, any>): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(items, () => {
        if (chrome.runtime?.lastError) {
          console.warn('[CQD Analytics] storageSet failed:', chrome.runtime.lastError.message);
          resolve(false);
          return;
        }
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

// --- Stats Helpers ---

export function normalizeStats(raw: any): LocalStats {
  const source = raw && typeof raw === 'object' ? raw : {};
  const byType = source.byType && typeof source.byType === 'object' ? source.byType : {};
  const bySpeed = source.bySpeed && typeof source.bySpeed === 'object' ? source.bySpeed : {};
  const failByErrorType = source.failByErrorType && typeof source.failByErrorType === 'object'
    ? source.failByErrorType
    : {};
  const byLanguage = source.byLanguage && typeof source.byLanguage === 'object' ? source.byLanguage : {};

  return {
    total: typeof source.total === 'number' ? source.total : 0,
    byType,
    success: typeof source.success === 'number' ? source.success : 0,
    fail: typeof source.fail === 'number' ? source.fail : 0,
    cancelled: typeof source.cancelled === 'number' ? source.cancelled : 0,
    attempts: typeof source.attempts === 'number' ? source.attempts : 0,
    bySpeed: {
      fast: typeof bySpeed.fast === 'number' ? bySpeed.fast : 0,
      medium: typeof bySpeed.medium === 'number' ? bySpeed.medium : 0,
      slow: typeof bySpeed.slow === 'number' ? bySpeed.slow : 0,
    },
    bypassCount: typeof source.bypassCount === 'number' ? source.bypassCount : 0,
    failByErrorType,
    byLanguage,
    lastUpdated: typeof source.lastUpdated === 'number' ? source.lastUpdated : Date.now(),
  };
}

export async function loadStats(): Promise<LocalStats> {
  const raw = await storageGet(STORAGE_KEYS.STATS);
  return normalizeStats(raw);
}

export async function saveStats(stats: LocalStats): Promise<void> {
  await storageSet({ [STORAGE_KEYS.STATS]: stats });
}
