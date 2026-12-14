/**
 * Settings sync for the v2 engine (plan R1).
 *
 * The v2 bootstrap used to start the orchestrator without reading the saved
 * settings, so the popup's master switch (`extensionEnabled`) and the three
 * flag switches only reached the active tab, and only by a live message.
 * A reload, or any other open Classroom tab, showed buttons and badges again.
 *
 * This module reads the four keys once at start and then follows
 * `storage.onChanged`, so every tab honours the saved state.
 */

export const ENABLED_KEY = 'extensionEnabled';
export const FLAG_KEYS = [
  'commentsFlagEnabled',
  'editedFlagEnabled',
  'combinedFlagEnabled',
] as const;
export type FlagKey = (typeof FLAG_KEYS)[number];

interface StorageChange {
  newValue?: unknown;
}

/** The slice of `chrome.storage` this module needs (injected for tests). */
export interface SettingsStorage {
  local: { get(keys: string[]): Promise<Record<string, unknown>> };
  onChanged: {
    addListener(cb: (changes: Record<string, StorageChange>, area: string) => void): void;
    removeListener(cb: (changes: Record<string, StorageChange>, area: string) => void): void;
  };
}

export interface SettingsSyncHandlers {
  /** Called with the master switch state: once at start, then on each change. */
  onEnabledChange(enabled: boolean): void;
  /** Called per flag: once at start, then on each change. */
  onFlagChange(flag: FlagKey, enabled: boolean): void;
}

/** Every key defaults to ON: only an explicit `false` turns a feature off. */
const isOn = (value: unknown): boolean => value !== false;

/**
 * Read the saved settings, apply them, and keep following changes.
 * Returns a function that removes the listener.
 *
 * A storage read failure keeps the defaults (everything ON), which is the
 * same behaviour the extension had before this module existed.
 */
export async function installSettingsSync(
  storage: SettingsStorage,
  handlers: SettingsSyncHandlers,
): Promise<() => void> {
  let saved: Record<string, unknown> = {};
  try {
    saved = (await storage.local.get([ENABLED_KEY, ...FLAG_KEYS])) ?? {};
  } catch {
    saved = {};
  }

  for (const flag of FLAG_KEYS) handlers.onFlagChange(flag, isOn(saved[flag]));
  handlers.onEnabledChange(isOn(saved[ENABLED_KEY]));

  const listener = (changes: Record<string, StorageChange>, area: string): void => {
    if (area !== 'local' || !changes) return;
    for (const flag of FLAG_KEYS) {
      if (flag in changes) handlers.onFlagChange(flag, isOn(changes[flag]?.newValue));
    }
    if (ENABLED_KEY in changes) handlers.onEnabledChange(isOn(changes[ENABLED_KEY]?.newValue));
  };
  storage.onChanged.addListener(listener);
  return () => storage.onChanged.removeListener(listener);
}
