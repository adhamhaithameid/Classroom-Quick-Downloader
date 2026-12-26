// filepath: extension/src/ui/popup/view-state.ts
/**
 * One decision type per popup view decision (bead 0fvf, census
 * 2026-11-14): what the popup shows derives from state through these pure
 * unions instead of scattered flag reads. Pure module — no React, no
 * chrome APIs. App feeds its useReducer with these; the derivations are
 * the single owner of each view decision.
 */

import { DEFAULT_SETTINGS, type Settings } from '../settings/store';

/**
 * Top-level view decision (was: bare isClassroomTab reads at the body
 * ternary and the brand dot). Loading is deliberately NOT a view here —
 * it is an in-body state: the classroom body renders while settings load,
 * with toggles disabled and a "Loading…" status label.
 */
export type PopupView = { kind: 'off-site' } | { kind: 'classroom' };

export function derivePopupView(isClassroomTab: boolean): PopupView {
  return isClassroomTab ? { kind: 'classroom' } : { kind: 'off-site' };
}

/**
 * Header status decision (was: the extensionStatusLabel if-chain folding
 * loadingState, settings presence, tab detection, and the enabled flag).
 */
export type ExtensionStatus = 'off-site' | 'loading' | 'enabled' | 'disabled';

export function deriveExtensionStatus(inputs: {
  settingsLoaded: boolean;
  isClassroomTab: boolean;
  isEnabled: boolean;
}): ExtensionStatus {
  if (!inputs.isClassroomTab) return 'off-site';
  if (!inputs.settingsLoaded) return 'loading';
  return inputs.isEnabled ? 'enabled' : 'disabled';
}

// ============================================================================
// CORE VIEW STATE (bead r5bu, 0fvf phase B): the six scattered hooks
// (settings, loadingState, isClassroomTab and three for the engine picker, which
// went with the archive of the old engines) became one reducer with atomic transitions. Every action
// mirrors exactly one writer pair from App.tsx; the truth tables are pinned
// by tests/popup-core-reducer.test.ts.
// ============================================================================

export interface PopupCoreState {
  /** Null while the initial load is in flight (settingsLoading). */
  settings: Settings | null;
  settingsLoading: boolean;
  isClassroomTab: boolean;
}

export const POPUP_CORE_INITIAL: PopupCoreState = {
  settings: null,
  settingsLoading: true,
  isClassroomTab: false,
};

export type PopupCoreAction =
  /** Non-extension environment (pnpm dev): defaults + loaded, enabled. */
  | { type: 'dev-fallback-settings' }
  /** Initial load completes: settings land AND loading flips atomically. */
  | { type: 'settings-loaded'; settings: Settings }
  /** Live watch sync — ignored while the initial load is in flight. */
  | { type: 'settings-synced'; settings: Partial<Settings> }
  /** A handler already holding a full next Settings object. */
  | { type: 'settings-patched'; settings: Settings }
  | { type: 'tab-detected'; isClassroomTab: boolean };

export function popupCoreReducer(
  state: PopupCoreState,
  action: PopupCoreAction,
): PopupCoreState {
  switch (action.type) {
    case 'dev-fallback-settings':
      // Was: setSettings(prev => ({ ...DEFAULT_SETTINGS, ...prev,
      // extensionEnabled: true })) + setLoadingState(false).
      return {
        ...state,
        settings: { ...DEFAULT_SETTINGS, ...(state.settings ?? {}), extensionEnabled: true },
        settingsLoading: false,
      };
    case 'settings-loaded':
      return { ...state, settings: action.settings, settingsLoading: false };
    case 'settings-synced':
      // Was: setSettings(prev => (prev ? updated : prev)) — syncs are
      // ignored until the initial load landed.
      return state.settings == null ? state : { ...state, settings: { ...state.settings, ...action.settings } };
    case 'settings-patched':
      return { ...state, settings: action.settings };
    case 'tab-detected':
      return { ...state, isClassroomTab: action.isClassroomTab };
  }
}
