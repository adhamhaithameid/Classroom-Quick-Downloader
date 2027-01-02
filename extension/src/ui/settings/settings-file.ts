// filepath: extension/src/ui/settings/settings-file.ts
/** The settings as a file: save them, and load them on another computer. */
import { DEFAULT_SETTINGS, migrateRawSettings, SETTINGS_KEYS, type Settings, type SettingsKey } from './store';

/** What the user agreed to. It is not in the file, and a reset does not touch it. */
const CONSENT: readonly SettingsKey[] = ['apiBetaConfirmed', 'copyrightReminderAcknowledged', 'usageStatsEnabled', 'usageStatsAnswered'];
const KEYS = SETTINGS_KEYS.filter((key) => !CONSENT.includes(key));
const MARK = 'classroom-quick-downloader-settings';
const MAX_TEXT = 200;

const only = (settings: Settings, keys: readonly SettingsKey[]): Partial<Settings> => Object.fromEntries(keys.map((key) => [key, settings[key]])) as Partial<Settings>;

export const settingsAsText = (settings: Settings): string => JSON.stringify({ file: MARK, settings: only(settings, KEYS) }, null, 2);

/** Null: not a file of ours. A value that we do not know becomes the default one. */
export function settingsFromText(text: string): Partial<Settings> | null {
  try {
    const { file, settings } = JSON.parse(text) as { file?: unknown; settings?: Record<string, unknown> };
    if (file !== MARK || typeof settings !== 'object' || settings === null) return null;
    const known = KEYS.filter((key) => key in settings);
    if (known.some((key) => typeof settings[key] === 'string' && (settings[key] as string).length > MAX_TEXT)) return null;
    return only(migrateRawSettings(settings).settings, known);
  } catch {
    return null;
  }
}

export const defaultSettings = (): Partial<Settings> => only(DEFAULT_SETTINGS, KEYS);
