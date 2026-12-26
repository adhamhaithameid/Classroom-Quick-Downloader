// filepath: extension/src/engines/adopt-v4.ts
/**
 * ADOPT V4: move installs that stored an older engine onto V4, once.
 *
 * V4 holds everything 'v2', 'v3' and 'auto' did, so a stored value of those is
 * dropped and the default (V4) applies. 'legacy' stays: its user left the newer
 * engines on purpose. After this one move, a pick in the popup is never touched.
 */

import { MODE_STORAGE_KEY } from './engine-mode-key';

export const V4_ADOPTED_KEY = 'cqdV4Adopted';
const REPLACED_BY_V4: readonly unknown[] = ['v2', 'v3', 'auto', 'shadow'];

export async function adoptV4Once(): Promise<void> {
  const local = chrome.storage.local;
  const stored = await local.get([MODE_STORAGE_KEY, V4_ADOPTED_KEY]);
  if (stored?.[V4_ADOPTED_KEY] === true) return;
  if (REPLACED_BY_V4.includes(stored?.[MODE_STORAGE_KEY])) await local.remove(MODE_STORAGE_KEY);
  await local.set({ [V4_ADOPTED_KEY]: true });
}
