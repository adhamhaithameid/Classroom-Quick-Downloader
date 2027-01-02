/**
 * ============================================================================
 * BACKGROUND ENTITLEMENT WIRING — ports, license id, startup check
 * (bead 0h4d.2.3; pure logic lives in src/entitlement/, no chrome imports there)
 * ============================================================================
 *
 * Module surface for Pro gating: `entitlement` (the controller) and
 * `isPro()`. The Pro build wave (3.x) adds the call sites; this bead only
 * checks on startup/install and exposes the surface. A lock NEVER disables
 * free features — isPro() false must behave exactly like the pre-module
 * extension in outcomes.
 *
 * Only a user with a license key sends anything: the key and the license id.
 */

import { WORKER_BASE_URL } from '../utils/analytics/constants';
import { createEntitlementController } from '../../src/entitlement/activate';
import { createChromeLocalStoragePort } from '../../src/entitlement/cache';

/** Standalone install id for installs whose stats record does not exist yet. */
export const INSTALL_ID_STORAGE_KEY = 'cqd_install_id_v1';

let cachedInstallId: string | null = null;

function makeRandomId(): string {
  try {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (typeof c?.randomUUID === 'function') return c.randomUUID();
  } catch {
    // fall through to the manual id
  }
  return `cqd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function storageGet(keys: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(keys, (res) => {
        void chrome.runtime?.lastError;
        resolve((res ?? {}));
      });
    } catch {
      resolve({});
    }
  });
}

function storageSet(kv: Record<string, unknown>): Promise<void> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(kv, () => {
        void chrome.runtime?.lastError;
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

/**
 * The id that a license call sends: made and stored only when there is a key.
 * Nothing else reads it, and no other user has one.
 */
export async function resolveInstallId(): Promise<string> {
  if (cachedInstallId) return cachedInstallId;
  const stored = await storageGet([INSTALL_ID_STORAGE_KEY]);
  const existing = stored[INSTALL_ID_STORAGE_KEY];
  if (typeof existing === 'string' && existing) {
    cachedInstallId = existing;
    return cachedInstallId;
  }
  const fresh = makeRandomId();
  await storageSet({ [INSTALL_ID_STORAGE_KEY]: fresh });
  cachedInstallId = fresh;
  return fresh;
}

/**
 * The background entitlement controller: cached-first, offline-tolerant
 * checks over the existing worker base URL and the shared verify config.
 */
export const entitlement = createEntitlementController({
  storage: createChromeLocalStoragePort(),
  http: (url, init) => fetch(url, init),
  getInstallId: resolveInstallId,
  workerBaseUrl: WORKER_BASE_URL,
});

/** Pro flag ONLY — licensed|grace; a lock never touches a free code path. */
export function isPro(): boolean {
  return entitlement.isPro();
}

/**
 * Startup/install check: cache serves instantly (offline-tolerant); a
 * background refresh converges the token when online. Never throws.
 */
export async function runStartupEntitlementCheck(): Promise<void> {
  try {
    await entitlement.checkEntitlement();
  } catch {
    // Entitlement problems must never break background startup.
  }
}
