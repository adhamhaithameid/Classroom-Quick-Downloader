// filepath: extension/src/v2/orchestrator/mode-controller.ts
/**
 * ============================================================================
 * MODE CONTROLLER — The Gatekeeper for Engine Modes
 * ============================================================================
 *
 * This module handles reading and writing the engine mode setting
 * from chrome.storage, and wiring it to the EngineRegistry.
 *
 * The mode is stored in chrome.storage.local under the key 'cqdV2Mode'.
 * Possible values: 'legacy' | 'shadow' | 'v2' | 'v3' | 'v4'
 *
 * Why chrome.storage.local instead of .sync?
 * Because shadow mode is a per-device debugging tool. I don't want
 * someone turning on shadow mode on their laptop and having it
 * propagate to their school Chromebook. Each device should be
 * independent for testing purposes.
 *
 * The flow:
 * 1. Extension loads → readMode() reads from storage (default: 'v4',
 *    DEFAULT_MODE below)
 * 2. Mode is set in the EngineRegistry
 * 3. User changes mode via the popup's engine control → setMode() writes to storage
 * 4. Registry fires onModeChange callback → Orchestrator re-initializes
 *
 * Why not just put this in the registry? Separation of concerns.
 * The registry is a pure TypeScript class with no browser API deps.
 * This module handles the browser-specific chrome.storage integration.
 * This makes the registry testable with Vitest (no chrome mock needed).
 *
 * I also added a chrome.runtime.onMessage listener so the popup can
 * change the mode without the user needing to open the debug panel.
 * This is important for the rollback scenario — if V2 breaks something,
 * the user can switch back from the extension popup.
 *
 * @author Adham — keeping the popup → content script pipeline working
 * @since v4.0.0
 */

import type { EngineMode } from '../../engines/types';
import { engineRegistry } from '../../engines/engine-registry';
import { loadEngineBase } from '../../engines/engine-base';
import { MODE_STORAGE_KEY } from '../../engines/engine-mode-key';
import { DEFAULT_ENGINE_MODE, isEngineMode, resolveStoredMode } from '../../engines/engine-profile';

/**
 * A stored mode may still be 'auto', from versions that chose between engines.
 * It now runs V4 (resolveStoredMode); the registry only sees concrete modes.
 */
export type StoredEngineMode = EngineMode | 'auto';

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * The chrome.storage key for the engine mode.
 *
 * I prefixed it with 'cqdV2' so it doesn't collide with any
 * existing V1 storage keys. The V1 code uses 'cqd-' prefix
 * for its keys, so 'cqdV2Mode' is safe.
 */
/** The chrome.storage key for the engine mode. Single source of truth:
 * content/mode-gate.ts and the popup read mode through this module. */
export { MODE_STORAGE_KEY };

/**
 * The default mode when no setting is found in storage.
 *
 * z57 (S10 tail, 2026-09-17): the flip to 'v2' is RESTORED. The S10
 * rollback (back to 'legacy', after eb93be36) existed because v2 mode had
 * no interactive download path. That parity gap is closed:
 * - delegated button clicks publish 'download:requested' on the page bus
 *   and the S6 bridge relay → background machine settles them (S1)
 * - v2 discovers docs/sheets/slides/drawings anchors like V1 (S2)
 * - the Download All group machine runs staggered bus requests with
 *   cancel over CQD_CANCEL_DOWNLOAD (S3)
 * - v2 badges carry the exact V1 markup contract the QA journeys pin (S4)
 * Legacy stays available as the explicit rollback mode via the popup's
 * engine-mode control (cqdV2Mode='legacy').
 *
 * Rollout history:
 * 1. 'shadow' was reverted to an explicit opt-in (2026-08) after it
 *    shipped double scanning as a permanent CPU/battery tax (D9)
 * 2. Default flipped to 'v2' (S10 T4, eb93be36) — REVERTED to 'legacy'
 *    after fresh-build QA acceptance failed (interactive parity gap)
 * 3. Re-flipped to 'v2' (z57) once V2 reached interactive parity and the
 *    qa-chromium journeys passed on a fresh v2-default build
 * 4. Default moved to 'v4' (2026-12): V2's page work with resilient post and
 *    file discovery, V3's API assist where allowed, the new download engine.
 *    'v2' and 'legacy' stay as rollback modes.
 *
 * To roll back: set cqdV2Mode='legacy' in chrome.storage.local
 * (or use the popup's engine-mode control).
 */
/**
 * The shipped default mode, exported so tests (and docs) can assert it:
 * docs and code must never disagree about this again (D9).
 */
export const DEFAULT_MODE: EngineMode = DEFAULT_ENGINE_MODE;

// ============================================================================
// READ / WRITE
// ============================================================================

/**
 * Read the current mode from chrome.storage.
 *
 * Falls back to DEFAULT_MODE if:
 * - Storage is empty (first install)
 * - Storage has an invalid value (data corruption)
 * - Storage read fails (permissions issue, quota exceeded)
 *
 * I've wrapped everything in try/catch because chrome.storage can throw
 * in restricted contexts (like if the extension is suspended).
 */
export async function readMode(): Promise<EngineMode> {
  // 82gr: the engineBase flag must be loaded before any gate reads it; every
  // startup mode read (bootstrap, mode gate) passes through here first.
  await loadEngineBase();
  return resolveStoredMode(await readStoredChoice());
}

/** The raw choice, where nothing stored means 'auto'. */
export async function readStoredChoice(): Promise<unknown> {
  try {
    // chrome.storage might not be available in all contexts
    // (e.g., in Vitest tests without a chrome mock)
    if (typeof chrome === 'undefined' || !chrome?.storage?.local) return undefined;
    return (await chrome.storage.local.get(MODE_STORAGE_KEY))[MODE_STORAGE_KEY];
  } catch (e) {
    console.warn(`[CQD Mode] Failed to read mode from storage:`, e);
    return undefined;
  }
}

/**
 * Write a mode to chrome.storage and update the registry.
 *
 * This is the "official" way to change the engine mode.
 * It writes to storage first (so the setting persists across reloads),
 * then updates the registry (which triggers the mode change callback
 * in the orchestrator).
 */
export async function setMode(mode: EngineMode, stored: StoredEngineMode = mode): Promise<void> {
  if (!isValidMode(mode)) {
    console.error(`[CQD Mode] Invalid mode: "${mode}". Must be: legacy, shadow, v2, v3, v4`);
    return;
  }

  try {
    // Write to storage
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      await chrome.storage.local.set({ [MODE_STORAGE_KEY]: stored });
    }

    // Update the registry (fires the mode change callback)
    engineRegistry.setMode(mode);

    console.log(`[CQD Mode] Mode set to: ${mode}`);
  } catch (e) {
    console.error(`[CQD Mode] Failed to set mode:`, e);
  }
}

// ============================================================================
// INITIALIZATION
// ============================================================================

/**
 * Initialize the mode controller.
 *
 * Call this at startup to:
 * 1. Read the mode from storage
 * 2. Set it in the registry
 * 3. Set up the message listener for remote mode changes
 *
 * This should be called BEFORE the orchestrator starts so the
 * registry has the correct mode before any engines are initialized.
 */
export async function initModeController(onChoice: (stored: unknown) => void = () => {}): Promise<void> {
  // 1. Read saved mode
  const mode = await readMode();
  engineRegistry.setMode(mode);

  console.log(`[CQD Mode] Initialized with mode: ${mode}`);

  // 2. Listen for mode change messages from popup/background
  if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'cqd-set-mode' && isValidStoredMode(message.mode)) {
        const mode = resolveStoredMode(message.mode);
        onChoice(message.mode);
        // 'auto' stays 'auto' in storage; only the engine that runs is V4.
        void setMode(mode, message.mode).then(() => sendResponse({ success: true, mode }));
        return true; // Keep the message channel open for async response
      }
    });
  }

  // 3. Listen for storage changes (e.g., from another tab)
  if (typeof chrome !== 'undefined' && chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[MODE_STORAGE_KEY]) {
        const newMode = changes[MODE_STORAGE_KEY].newValue;
        // A removed key means the default again (the V4 adoption removes it).
        const mode = resolveStoredMode(newMode);
        onChoice(newMode);
        engineRegistry.setMode(mode);
        console.log(`[CQD Mode] Mode updated from storage change: ${mode}`);
      }
    });
  }
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Validate that a value is a valid EngineMode.
 */
export function isValidMode(value: unknown): value is EngineMode {
  return isEngineMode(value);
}

/** Storage validity: concrete modes plus the router's 'auto' opt-in. */
function isValidStoredMode(value: unknown): value is StoredEngineMode {
  return value === 'auto' || isValidMode(value);
}
