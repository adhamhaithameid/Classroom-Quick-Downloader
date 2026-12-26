// filepath: extension/entrypoints/content/mode-gate.ts
/**
 * MODE GATE — keeps the V1 self-starting stacks inert while V2 renders.
 * ============================================================================
 *
 * The engine mode lives in chrome.storage.local under 'cqdV2Mode' and is
 * owned by src/v2/orchestrator/mode-controller.ts. While the mode is 'v2'
 * the V2 engine owns rendering, so the six V1 self-starting stacks must
 * not start. Every other mode lets V1 behave exactly as before:
 *   - 'legacy' → V1 renders (rollback mode)
 *   - 'shadow' → V1 renders, V2 compares silently
 *   - 'v3'     → the V2 render layer draws, so the V1 stacks stay inert
 *
 * The flow:
 * 1. A V1 entrypoint wraps its start/stop pair in gateV1Stack()
 * 2. onEngineModeChange fires immediately with the current suppression
 * 3. chrome.storage.onChanged re-fires it on live mode flips
 * 4. Suppressed → the stack's own stop path runs; unsuppressed → the
 *    stack hot-starts if the entrypoint's own gating wanted it running
 *
 * The single source of truth for the storage key and the default mode is
 * mode-controller.ts and engine-profile.ts (resolveStoredMode) — this
 * module consumes them instead of holding its own copy (#887).
 *
 * @author Adham — one gate to keep the rollback honest
 * @since v4.1.0
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const chrome: any;

import {
  DEFAULT_MODE,
  MODE_STORAGE_KEY,
  readMode,
} from '../../src/v2/orchestrator/mode-controller';
import {
  ENGINE_BASE_STORAGE_KEY,
  applyStoredEngineBase,
} from '../../src/engines/engine-base';
import { ARCHIVED_ENGINES_RUN, profileOf, resolveStoredMode } from '../../src/engines/engine-profile';
import { isPageOnFallback, onPageFallbackChange } from '../../src/engines/auto/page-fallback';
import type { EngineMode } from '../../src/engines/types';

export type { EngineMode };

/**
 * One engine draws, never two. In 'v3' the V2 render layer draws in every case,
 * also when the API is not available. V1 used to start there as well, and each
 * file got two buttons, one of them hidden.
 */
function suppressesV1(mode: EngineMode): boolean {
  return profileOf(mode).renderer === 'v2';
}

/**
 * True when the V1 self-starting stacks must stay inert (V2 renders).
 *
 * Storage-empty and invalid values fall back to DEFAULT_MODE.
 */
export async function isV1Suppressed(): Promise<boolean> {
  try {
    return suppressesV1(await readMode());
  } catch {
    return suppressesV1(DEFAULT_MODE);
  }
}

/**
 * Fires immediately with the current suppression, then on every
 * chrome.storage.onChanged flip of the engine-mode key.
 * Returns an unsubscribe function.
 */
export function onEngineModeChange(cb: (suppressed: boolean) => void): () => void {
  const suppressedFrom = (mode: unknown): boolean =>
    suppressesV1(resolveStoredMode(mode));

  const safeCb = (suppressed: boolean): void => {
    try {
      cb(suppressed);
    } catch (e) {
      console.warn('[CQD ModeGate] suppression callback failed:', e);
    }
  };

  if (typeof chrome !== 'undefined' && chrome?.storage?.local?.get) {
    try {
      // Callback style: resolves synchronously in tests, async in production.
      // 82gr: the engineBase flag rides the same read, applied BEFORE the
      // suppression math so the gate never decides on a stale OFF.
      chrome.storage.local.get([MODE_STORAGE_KEY, ENGINE_BASE_STORAGE_KEY], (result: Record<string, unknown>) => {
        applyStoredEngineBase(result?.[ENGINE_BASE_STORAGE_KEY]);
        safeCb(suppressedFrom(result?.[MODE_STORAGE_KEY]));
      });
    } catch (e) {
      console.warn('[CQD ModeGate] initial mode read failed:', e);
    }
  } else {
    safeCb(suppressesV1(DEFAULT_MODE));
  }

  if (typeof chrome === 'undefined' || !chrome?.storage?.onChanged) {
    return () => {};
  }

  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ): void => {
    if (areaName !== 'local') return;
    const change = changes[MODE_STORAGE_KEY];
    if (!change) return;
    safeCb(suppressedFrom(change.newValue));
  };

  try {
    chrome.storage.onChanged.addListener(listener);
  } catch (e) {
    console.warn('[CQD ModeGate] failed to subscribe to storage changes:', e);
    return () => {};
  }

  return () => {
    try {
      chrome.storage.onChanged.removeListener(listener);
    } catch { /* ignore */ }
  };
}

/**
 * Wraps a V1 stack's start/stop pair with the engine-mode gate.
 *
 * The returned pair is a drop-in replacement for the callbacks the
 * entrypoint used to pass to subscribeToGlobalState: the stack starts
 * only when the caller's own gating asks for it AND the mode is not
 * 'v2'. A live flip to 'v2' runs the stack's own stop path; a flip away
 * from 'v2' hot-starts it if the caller's gating wanted it running.
 */
export function gateV1Stack(opts: {
  start: () => void;
  stop: () => void;
}): { start: () => void; stop: () => void } {
  // The archived engines have no way to start in a shipped build.
  if (!ARCHIVED_ENGINES_RUN) return { start: () => undefined, stop: () => undefined };

  const { start, stop } = opts;
  // null until the first mode read lands; wanted tracks whether the
  // caller's own gating (enabled flag, tab state, ...) currently asks
  // for the stack — suppression must not flip that decision.
  let suppressed: boolean | null = null;
  let wanted = false;

  const apply = (): void => {
    if (suppressed === null) return;
    // Auto gives the page to these scripts when V4 failed on it.
    if (wanted && (!suppressed || isPageOnFallback())) {
      start();
    } else {
      stop();
    }
  };

  onEngineModeChange((s) => {
    suppressed = s;
    apply();
  });
  onPageFallbackChange(apply);

  return {
    start() {
      wanted = true;
      if (suppressed === null) {
        // First request may race the initial mode read — resolve, then apply.
        void isV1Suppressed().then((s) => {
          if (suppressed === null) {
            suppressed = s;
            apply();
          }
        });
        return;
      }
      apply();
    },
    stop() {
      wanted = false;
      apply();
    },
  };
}
