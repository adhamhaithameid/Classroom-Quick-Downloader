import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  loadSettings,
  migrateRawSettings,
  saveSetting,
  watchSettings,
} from '../src/ui/settings/store';

// ============================================================================
// SETTINGS STORE (bead 0h4d.1.8, plan
// docs/superpowers/plans/2026-09-28-options-page.md). One load/save/watch
// API shared by popup + options. COMPAT CONSTRAINT: the keys stay FLAT
// in chrome.storage.local — content scripts and the background read them
// directly (v2_bootstrap.content, flags.ts, global-state.ts, index.ts).
// v2 = the same flat keys + a cqdSettingsSchemaVersion marker, with explicit
// migration that fills missing keys from defaults.
// ============================================================================

type LocalArea = {
  get: (keys: unknown, cb: (r: unknown) => void) => void;
  set: (kv: unknown, cb?: () => void) => void;
};

function installStorage(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial };
  const setSpy = vi.fn((kv: Record<string, unknown>, cb?: () => void) => {
    Object.assign(store, kv);
    cb?.();
  });
  const getSpy = vi.fn((keys: unknown, cb: (r: unknown) => void) => {
    const res: Record<string, unknown> = {};
    if (Array.isArray(keys)) for (const k of keys) res[k] = store[k];
    else res[keys as string] = store[keys as string];
    cb(res);
  });
  (chrome.storage.local as unknown as LocalArea).get = getSpy as unknown as LocalArea['get'];
  (chrome.storage.local as unknown as LocalArea).set = setSpy as unknown as LocalArea['set'];
  return { store, setSpy, getSpy };
}

describe('settings store (0h4d.1.8)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (chrome.storage.onChanged as any) = { addListener: vi.fn(), removeListener: vi.fn() };
  });

  it('exposes the flat keys (compat: content scripts read them directly)', () => {
    expect([...SETTINGS_KEYS].sort()).toEqual([
      'apiBetaConfirmed',
      'celebrationsEnabled',
      'classroomTheme',
      'combinedFlagEnabled',
      'commentsFlagEnabled',
      'copyrightReminderAcknowledged',
      'copyrightReminderEachTime',
      'downloadAllEnabled',
      'downloadEngine',
      'downloadFolder',
      'dueDatesEnabled',
      'editedFlagEnabled',
      'extensionEnabled',
      'fileButtonsEnabled',
      'filesAtOnce',
      'googleFileFormat',
      'gradesFileEnabled',
      'language',
      'liveIconEnabled',
      'namingTemplate',
      'photoZoomEnabled',
      'popupTheme',
      'reducedMotionPreferred',
      'statusTagsEnabled',
      'topicButtonsEnabled',
      'usageStatsAnswered',
      'usageStatsEnabled',
      'zipFolders',
    ]);
    expect(DEFAULT_SETTINGS).toEqual({
      extensionEnabled: true,
      downloadAllEnabled: true,
      commentsFlagEnabled: true,
      editedFlagEnabled: true,
      combinedFlagEnabled: true,
      reducedMotionPreferred: false,
      apiBetaConfirmed: false,
      copyrightReminderAcknowledged: false,
      usageStatsEnabled: true,
      photoZoomEnabled: true,
      dueDatesEnabled: true,
      statusTagsEnabled: true,
      classroomTheme: 'light',
      namingTemplate: '',
      downloadFolder: '',
      downloadEngine: 'classic',
      fileButtonsEnabled: true,
      topicButtonsEnabled: true,
      celebrationsEnabled: true,
      liveIconEnabled: true,
      popupTheme: 'same',
      usageStatsAnswered: false,
      gradesFileEnabled: false,
      copyrightReminderEachTime: false,
      language: '',
      zipFolders: 'topic',
      googleFileFormat: 'office',
      filesAtOnce: 'auto',
    });
  });

  it('legal gate keys default to false — both consent moments are opt-in (legal round 2)', async () => {
    // apiBetaConfirmed: the API (beta) confirm card shows until the user
    // confirms once (legal-round2.html surface 03 T2).
    // copyrightReminderAcknowledged: the one-time copyright dialog gates the
    // first classroom-wide run (legal-round2.html surface 04 T1).
    installStorage();
    const settings = await loadSettings();
    expect(settings.apiBetaConfirmed).toBe(false);
    expect(settings.copyrightReminderAcknowledged).toBe(false);
    // Garbage never coerces a gate open.
    const { settings: migrated } = migrateRawSettings({
      apiBetaConfirmed: 'garbage',
      copyrightReminderAcknowledged: 42,
    });
    expect(migrated.apiBetaConfirmed).toBe(false);
    expect(migrated.copyrightReminderAcknowledged).toBe(false);
    // And a save round-trips through the flat key.
    await saveSetting('apiBetaConfirmed', true);
    await saveSetting('copyrightReminderAcknowledged', true);
    const after = await loadSettings();
    expect(after.apiBetaConfirmed).toBe(true);
    expect(after.copyrightReminderAcknowledged).toBe(true);
  });

  it('reducedMotionPreferred defaults to false — opt-IN, unlike the five on-by-default keys', async () => {
    // Missing/garbage values must not coerce to true like the legacy keys.
    installStorage();
    const settings = await loadSettings();
    expect(settings.reducedMotionPreferred).toBe(false);
    const { settings: migrated } = migrateRawSettings({ extensionEnabled: 'garbage' });
    expect(migrated.extensionEnabled).toBe(true);
    expect(migrated.reducedMotionPreferred).toBe(false);
  });

  it('migrateRawSettings fills missing keys from defaults and stamps schema v2', () => {
    const { settings, migrationWrites } = migrateRawSettings({ commentsFlagEnabled: false });
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, commentsFlagEnabled: false });
    expect(migrationWrites!.cqdSettingsSchemaVersion).toBe(2);
    // The filled keys are persisted so storage self-heals to the versioned shape.
    expect(migrationWrites!.extensionEnabled).toBe(true);
    expect(migrationWrites!.downloadAllEnabled).toBe(true);
    expect(migrationWrites!.editedFlagEnabled).toBe(true);
    expect(migrationWrites!.combinedFlagEnabled).toBe(true);
    expect(migrationWrites!.reducedMotionPreferred).toBe(false);
    expect(migrationWrites!.apiBetaConfirmed).toBe(false);
    expect(migrationWrites!.copyrightReminderAcknowledged).toBe(false);
  });

  it('keeps the topic button away for a user who had no "Download All"', () => {
    expect(migrateRawSettings({ downloadAllEnabled: false }).settings.topicButtonsEnabled).toBe(false);
    expect(migrateRawSettings({ downloadAllEnabled: false, topicButtonsEnabled: true }).settings.topicButtonsEnabled).toBe(true);
  });

  it('migrateRawSettings passes a complete v2 payload through without writes', () => {
    const full = {
      extensionEnabled: false,
      downloadAllEnabled: true,
      commentsFlagEnabled: true,
      editedFlagEnabled: true,
      combinedFlagEnabled: false,
      reducedMotionPreferred: true,
      apiBetaConfirmed: true,
      copyrightReminderAcknowledged: true,
      usageStatsEnabled: false,
      namingTemplate: '{course}/{filename}',
      downloadFolder: 'School',
      downloadEngine: 'new',
      classroomTheme: 'dark',
      photoZoomEnabled: false,
      dueDatesEnabled: true,
      statusTagsEnabled: true,
      fileButtonsEnabled: true,
      topicButtonsEnabled: true,
      celebrationsEnabled: true,
      liveIconEnabled: true,
      popupTheme: 'same',
      usageStatsAnswered: false,
      gradesFileEnabled: false,
      copyrightReminderEachTime: false,
      language: '',
      zipFolders: 'none',
      googleFileFormat: 'office',
      filesAtOnce: 'auto',
      cqdSettingsSchemaVersion: 2,
    };
    const { settings, migrationWrites } = migrateRawSettings(full);
    expect(settings.extensionEnabled).toBe(false);
    expect(settings.combinedFlagEnabled).toBe(false);
    expect(settings.reducedMotionPreferred).toBe(true);
    expect(settings.apiBetaConfirmed).toBe(true);
    expect(settings.namingTemplate).toBe('{course}/{filename}');
    expect(settings.downloadEngine).toBe('new');
    expect(settings.copyrightReminderAcknowledged).toBe(true);
    expect(settings.classroomTheme).toBe('dark');
    expect(migrationWrites).toBeNull();
  });

  it('a classroom theme that does not exist becomes light', () => {
    expect(migrateRawSettings({ classroomTheme: 'purple' }).settings.classroomTheme).toBe('light');
  });

  it('saveSetting writes the reducedMotionPreferred key and watch normalizes it', async () => {
    installStorage();
    await saveSetting('reducedMotionPreferred', true);
    const settings = await loadSettings();
    expect(settings.reducedMotionPreferred).toBe(true);
  });

  it('loadSettings reads and normalizes storage (false respected, missing defaulted)', async () => {
    installStorage({ extensionEnabled: false });
    const settings = await loadSettings();
    expect(settings.extensionEnabled).toBe(false);
    expect(settings.downloadAllEnabled).toBe(true);
  });

  it('saveSetting writes the flat key', async () => {
    const { store } = installStorage();
    await saveSetting('commentsFlagEnabled', false);
    expect(store.commentsFlagEnabled).toBe(false);
  });

  it('watchSettings fires on relevant local changes with normalized settings', () => {
    installStorage();
    const seen: Array<Record<string, unknown>> = [];
    const unwatch = watchSettings((s) => seen.push({ ...s }));

    const listener = (chrome.storage.onChanged.addListener as any).mock.calls[0][0];
    listener(
      { extensionEnabled: { newValue: false } },
      'local',
    );
    expect(seen[seen.length - 1].extensionEnabled).toBe(false);

    // Other areas/keys are ignored.
    listener({ somethingElse: { newValue: 1 } }, 'local');
    listener({ extensionEnabled: { newValue: true } }, 'sync');
    expect(seen).toHaveLength(1);

    unwatch();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
  });

  it('watchSettings reports only the changed keys, never a default for the rest', () => {
    installStorage();
    const calls: unknown[] = [];
    watchSettings((changed) => calls.push(changed));
    const listener = (chrome.storage.onChanged.addListener as any).mock.calls[0][0];
    listener({ extensionEnabled: { newValue: false } }, 'local');
    listener({ downloadEngine: { newValue: 'new' } }, 'local');
    expect(calls).toEqual([{ extensionEnabled: false }, { downloadEngine: 'new' }]);
  });

  it('loadSettings runs the migration write once when keys are missing', async () => {
    const { setSpy } = installStorage({ commentsFlagEnabled: false });
    await loadSettings();
    expect(setSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cqdSettingsSchemaVersion: 2, extensionEnabled: true }),
      expect.any(Function),
    );
  });
});
