/**
 * ============================================================================
 * SETTINGS STORE — one load/save/watch API for popup + options
 * (bead 0h4d.1.8, plan docs/superpowers/plans/2026-09-28-options-page.md)
 * ============================================================================
 *
 * COMPAT CONSTRAINT: the keys stay FLAT in chrome.storage.local —
 * content scripts (v2_bootstrap.content, comment_frame.content,
 * edited_frame.content, content/flags.ts) and the background (index.ts,
 * utils/global-state.ts, src/v2/render/flag-renderer.ts) read them directly.
 * A nested v2 object would break every one of them, so schema v2 = the same
 * flat keys + a cqdSettingsSchemaVersion marker, with an explicit migration
 * that back-fills missing keys from defaults (storage self-heals to the
 * versioned shape on first load).
 *
 * Live-apply contract: toggles save optimistically; watchSettings delivers
 * normalized settings on any relevant storage change, so both surfaces react
 * live (the popup's existing behavior, now shared).
 */

export type BooleanSettingsKey =
  | 'extensionEnabled'
  | 'downloadAllEnabled'
  | 'commentsFlagEnabled'
  | 'editedFlagEnabled'
  | 'combinedFlagEnabled'
  | 'reducedMotionPreferred'
  // Legal round 2 consent moments (legal-round2.html, owner-approved):
  // apiBetaConfirmed — the API (beta) confirm card shows on the first v3
  //   pick until the user confirms once (popup seam).
  // copyrightReminderAcknowledged — the one-time copyright dialog gates the
  //   first classroom-wide run (classroom-download-controller seam).
  // Both stay FLAT like every other key; both are opt-in moments, so the
  // defaults are false and garbage never coerces them open.
  | 'apiBetaConfirmed'
  | 'copyrightReminderAcknowledged'
  // Anonymous usage stats (counts and error reports to the analytics
  // worker). On by default on Chrome and Edge; on Firefox the browser's own
  // data-collection consent also has to allow it
  // (src/privacy/usage-stats-consent.ts).
  | 'usageStatsEnabled'
  // The user answered the question about the stats. Chrome and Edge send nothing before.
  | 'usageStatsAnswered'
  // What the extension adds to the Classroom page (src/v2/render/page/).
  | 'photoZoomEnabled'
  | 'dueDatesEnabled'
  | 'statusTagsEnabled'
  | 'fileButtonsEnabled'
  | 'topicButtonsEnabled'
  | 'celebrationsEnabled'
  | 'liveIconEnabled'
  // The zip of "View your work" gets a table with the grades.
  | 'gradesFileEnabled'
  // Shows the copyright dialog before each download of a class, not once.
  | 'copyrightReminderEachTime';

/**
 * 0h4d.3.1: the user's naming template ('' = off — files keep today's flat
 * names). String key, still FLAT in storage like every other setting; the
 * migration back-fills it from the default like the boolean keys.
 */
export type StringSettingsKey =
  | 'namingTemplate'
  | 'downloadFolder'
  | 'downloadEngine'
  | 'classroomTheme'
  // The popup's own theme. 'same' follows classroomTheme.
  | 'popupTheme'
  // A tag such as 'ar', or '' for the language of Classroom.
  | 'language'
  | 'zipFolders'
  | 'googleFileFormat'
  | 'filesAtOnce';

/**
 * Which download engine saves files: 'classic' (the original handler) or
 * 'new' (entrypoints/background/download-engine). Classic by default until
 * the new engine has run a release behind this switch.
 */
export type DownloadEngineChoice = 'classic' | 'new';
export const DOWNLOAD_ENGINE_CHOICES: readonly DownloadEngineChoice[] = ['classic', 'new'];

/** 'light' is Classroom as Google makes it. 'auto' follows the device. */
export type ClassroomTheme = 'light' | 'dark' | 'auto';
export const CLASSROOM_THEMES: readonly ClassroomTheme[] = ['light', 'dark', 'auto'];
export const POPUP_THEMES = ['same', ...CLASSROOM_THEMES] as const;

/** The folders in a zip: topic and post, post, or none. */
export const ZIP_FOLDERS = ['topic', 'post', 'none'] as const;
export const GOOGLE_FILE_FORMATS = ['office', 'pdf'] as const;
export const FILES_AT_ONCE = ['auto', '1', '2', '3', '5', '8'] as const;

/** String settings with a fixed list of values. */
const CHOICES: Partial<Record<SettingsKey, readonly string[]>> = {
  downloadEngine: DOWNLOAD_ENGINE_CHOICES,
  classroomTheme: CLASSROOM_THEMES,
  popupTheme: POPUP_THEMES,
  zipFolders: ZIP_FOLDERS,
  googleFileFormat: GOOGLE_FILE_FORMATS,
  filesAtOnce: FILES_AT_ONCE,
};

export type SettingsKey = BooleanSettingsKey | StringSettingsKey;

export type Settings = Record<BooleanSettingsKey, boolean> & Record<StringSettingsKey, string>;

export const BOOLEAN_SETTINGS_KEYS: readonly BooleanSettingsKey[] = [
  'extensionEnabled',
  'downloadAllEnabled',
  'commentsFlagEnabled',
  'editedFlagEnabled',
  'combinedFlagEnabled',
  'reducedMotionPreferred',
  'apiBetaConfirmed',
  'copyrightReminderAcknowledged',
  'usageStatsEnabled',
  'usageStatsAnswered',
  'photoZoomEnabled',
  'dueDatesEnabled',
  'statusTagsEnabled',
  'fileButtonsEnabled',
  'topicButtonsEnabled',
  'celebrationsEnabled',
  'liveIconEnabled',
  'gradesFileEnabled',
  'copyrightReminderEachTime',
];
export const STRING_SETTINGS_KEYS: readonly StringSettingsKey[] = ['namingTemplate', 'downloadFolder', 'downloadEngine', 'classroomTheme', 'popupTheme', 'language', 'zipFolders', 'googleFileFormat', 'filesAtOnce'];
export const SETTINGS_KEYS: readonly SettingsKey[] = [
  ...BOOLEAN_SETTINGS_KEYS,
  ...STRING_SETTINGS_KEYS,
];

export const DEFAULT_SETTINGS: Settings = {
  extensionEnabled: true,
  downloadAllEnabled: true,
  commentsFlagEnabled: true,
  editedFlagEnabled: true,
  combinedFlagEnabled: true,
  // Opt-IN (Stillwater, audit finding 9): motion stays on unless the user
  // asks for calm. Every other key is on-unless-explicitly-false.
  reducedMotionPreferred: false,
  // Consent moments default CLOSED: the confirm card and the copyright
  // dialog show until the user acts (legal round 2, surfaces 03 T2 / 04 T1).
  apiBetaConfirmed: false,
  copyrightReminderAcknowledged: false,
  usageStatsEnabled: true,
  usageStatsAnswered: false,
  photoZoomEnabled: true,
  dueDatesEnabled: true,
  statusTagsEnabled: true,
  fileButtonsEnabled: true,
  topicButtonsEnabled: true,
  celebrationsEnabled: true,
  liveIconEnabled: true,
  gradesFileEnabled: false,
  copyrightReminderEachTime: false,
  // Template OFF by default: files keep today's flat names until the user picks one.
  namingTemplate: '',
  // #865: one folder inside Downloads for every file ('' = Downloads itself).
  downloadFolder: '',
  downloadEngine: 'classic',
  classroomTheme: 'light',
  popupTheme: 'same',
  language: '',
  zipFolders: 'topic',
  googleFileFormat: 'office',
  filesAtOnce: 'auto',
};

export const SETTINGS_SCHEMA_VERSION = 2;
export const SETTINGS_SCHEMA_KEY = 'cqdSettingsSchemaVersion';

/**
 * Normalize one storage value against its key's default: a real boolean
 * wins; anything else (missing, removed, corrupt) falls back to the key's
 * default — so the on-by-default keys keep the popup's `!== false`
 * semantics, and reducedMotionPreferred (default false) cannot coerce a
 * missing value into ON.
 */
function coerce(key: SettingsKey, value: unknown): boolean | string {
  const choices = CHOICES[key];
  if (choices) return choices.includes(value as string) ? (value as string) : DEFAULT_SETTINGS[key];
  if (typeof value === typeof DEFAULT_SETTINGS[key]) return value as boolean | string;
  return DEFAULT_SETTINGS[key];
}

export interface MigrationResult {
  settings: Settings;
  /** Keys to persist when the payload was incomplete/older; null when current. */
  migrationWrites: Record<string, unknown> | null;
}

/**
 * Normalize a raw storage payload into Settings. Incomplete (pre-v2) payloads
 * back-fill from defaults and produce migration writes so storage self-heals
 * to the versioned shape.
 */
export function migrateRawSettings(raw: Record<string, unknown>): MigrationResult {
  const missing = SETTINGS_KEYS.filter((k) =>
    CHOICES[k]
      ? !CHOICES[k].includes(raw[k] as string)
      : typeof raw[k] !== ((STRING_SETTINGS_KEYS as readonly string[]).includes(k) ? 'string' : 'boolean'),
  );
  const settings = {} as Settings;
  for (const k of BOOLEAN_SETTINGS_KEYS) {
    settings[k] = coerce(k, raw[k]) as boolean;
  }
  for (const k of STRING_SETTINGS_KEYS) {
    settings[k] = coerce(k, raw[k]) as string;
  }
  // Before 1.9.36 one switch was for both.
  if (raw.topicButtonsEnabled === undefined) settings.topicButtonsEnabled = settings.downloadAllEnabled;
  if (missing.length > 0 || raw[SETTINGS_SCHEMA_KEY] !== SETTINGS_SCHEMA_VERSION) {
    const writes: Record<string, unknown> = {};
    for (const k of missing) writes[k] = settings[k];
    writes[SETTINGS_SCHEMA_KEY] = SETTINGS_SCHEMA_VERSION;
    return { settings, migrationWrites: writes };
  }
  return { settings, migrationWrites: null };
}

function storage(): chrome.storage.LocalStorageArea | undefined {
  return (globalThis as { chrome?: { storage?: { local?: chrome.storage.LocalStorageArea } } })
    .chrome?.storage?.local;
}

/** Read + normalize; a one-time migration write backfills and stamps v2. */
export async function loadSettings(): Promise<Settings> {
  const s = storage();
  if (!s) return { ...DEFAULT_SETTINGS };
  const raw = await new Promise<Record<string, unknown>>((resolve) => {
    try {
      s.get([...SETTINGS_KEYS, SETTINGS_SCHEMA_KEY], (res) => {
        void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime
          ?.lastError;
        resolve((res ?? {}));
      });
    } catch {
      resolve({});
    }
  });
  const { settings, migrationWrites } = migrateRawSettings(raw);
  if (migrationWrites) {
    await new Promise<void>((resolve) => {
      try {
        s.set(migrationWrites, () => {
          void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime
            ?.lastError;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }
  return settings;
}

/** Write one flat key (the popup's optimistic toggle path). */
export const saveSetting = (key: SettingsKey, value: boolean | string): Promise<void> => saveSettings({ [key]: value });

export async function saveSettings(values: Partial<Settings>): Promise<void> {
  const s = storage();
  if (!s) return;
  await new Promise<void>((resolve) => {
    try {
      s.set(values, () => {
        void (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime
          ?.lastError;
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

/**
 * Subscribe to live settings changes (storage.onChanged, local area, our
 * keys only). Returns the unsubscribe fn. Fires immediately per change with
 * the normalized settings.
 */
/** Calls `cb` with the settings that changed, and only those. */
export function watchSettings(cb: (changed: Partial<Settings>) => void): () => void {
  const onChanged = (
    globalThis as {
      chrome?: {
        storage?: { onChanged?: { addListener: (l: unknown) => void; removeListener: (l: unknown) => void } };
      };
    }
  ).chrome?.storage?.onChanged;
  if (!onChanged) return () => {};
  const listener = (
    changes: Record<string, { newValue?: unknown }>,
    area: string,
  ): void => {
    if (area !== 'local') return;
    const relevant = SETTINGS_KEYS.filter((k) => k in changes);
    if (relevant.length === 0) return;
    cb(Object.fromEntries(relevant.map((k) => [k, coerce(k, changes[k].newValue)])) as Partial<Settings>);
  };
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
}
