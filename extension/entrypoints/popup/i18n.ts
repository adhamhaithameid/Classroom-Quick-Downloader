// filepath: extension/entrypoints/popup/i18n.ts
/**
 * Popup i18n — chrome.i18n.getMessage with a TRANSLATIONS-style en fallback.
 *
 * Message names live in the generated chrome.i18n catalog
 * (`extension/_locales/en/messages.json`, produced by tools/generate-locales.mjs
 * from TRANSLATIONS in entrypoints/content/i18n.ts — the single source of
 * truth). The `fallback` strings below must stay byte-identical to the en
 * catalog entries; tests/popup-i18n.test.ts pins that coupling, and the
 * runtime fallback keeps the popup correct when chrome.i18n is unavailable
 * (dev preview) or a locale table lacks a key.
 *
 * Bead 770 scope boundary (deliberate, do not widen without a new bead):
 * ONLY the settings section headers and the Engine Mode row are wired here
 * (plus the Options container accounts switch, issue #1005).
 * The rest of the popup (brand header, analytics card, toggle labels,
 * changelog, About/share/footer) remains literal English until its own
 * follow-up — i18n-ing the whole popup was explicitly out of 770's scope.
 */

export const POPUP_MESSAGES = {
  popupExtensionSettings: { name: 'popup_extension_settings', fallback: 'Extension Settings' },
  popupSettingsSectionGeneral: { name: 'popup_settings_section_general', fallback: 'General' },
  popupSettingsSectionEngine: { name: 'popup_settings_section_engine', fallback: 'Engine' },
  popupSettingsSectionFlags: { name: 'popup_settings_section_flags', fallback: 'Flags' },
  popupEngineMode: { name: 'popup_engine_mode', fallback: 'Engine Mode' },
  popupEngineModeAuto: { name: 'popup_engine_mode_auto', fallback: 'Auto (recommended)' },
  popupEngineNoteAuto: {
    name: 'popup_engine_note_auto',
    fallback: 'Uses the newest engine. If a page fails, it switches by itself.',
  },
  popupEngineNoteV2: {
    name: 'popup_engine_note_v2',
    fallback: 'The engine before. Use it if Auto gives you trouble.',
  },
  popupEngineModeLegacy: { name: 'popup_engine_mode_legacy', fallback: 'Legacy' },
  popupEngineNoteLegacy: { name: 'popup_engine_note_legacy', fallback: 'The first engine. It gets no new fixes.' },
  popupEngineModeNew: { name: 'popup_engine_mode_new', fallback: 'New' },
  popupEngineModeApi: { name: 'popup_engine_mode_api', fallback: 'API (beta)' },
  // Options page, new engine card (issue #1005): the container accounts switch.
  popupUseContainers: { name: 'popup_use_containers', fallback: 'Use Firefox container accounts' },
  popupUseContainersDescription: {
    name: 'popup_use_containers_description',
    fallback:
      'Downloads from a container tab use that container\u2019s Google account. Firefox asks for the cookies permission once.',
  },
} as const;

export type PopupMessageKey = keyof typeof POPUP_MESSAGES;

/** Resolve a popup string: chrome.i18n catalog first, en fallback second. */
export function popupMessage(key: PopupMessageKey): string {
  const entry = POPUP_MESSAGES[key];
  try {
    // Read dynamically so test stubs and non-extension environments resolve
    // the same way; chrome.i18n returns '' for missing messages, which must
    // fall through to the en fallback rather than rendering an empty label.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const message = (globalThis as any).chrome?.i18n?.getMessage?.(entry.name);
    if (typeof message === 'string' && message.length > 0) return message;
  } catch {
    // getMessage throwing (no extension context) is not fatal — fall back.
  }
  return entry.fallback;
}
