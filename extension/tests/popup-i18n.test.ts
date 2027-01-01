// filepath: extension/tests/popup-i18n.test.ts
/**
 * Bead 770 — the texts of the options page that use chrome.i18n.
 * Decisions pinned here:
 *   - The popup resolves strings via chrome.i18n.getMessage and falls back to
 *     the hardcoded en strings when chrome.i18n is missing, returns '', or
 *     throws — a missing locale table must never render an empty label.
 *   - Every popup message name must exist in the generated en catalog with
 *     byte-identical text (the catalog is generated from TRANSLATIONS, the
 *     single source of truth).
 * The popup has its own words: tests/popup-words.test.ts.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POPUP_MESSAGES, popupMessage, type PopupMessageKey } from '../entrypoints/popup/i18n';

const EXTENSION_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stubGetMessage(impl: (name: string) => string) {
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage: vi.fn(impl),
    },
  });
}

describe('popup i18n catalog coupling (bead 770)', () => {
  it('every popup message name exists in the generated en catalog with identical text', () => {
    const en = JSON.parse(
      readFileSync(path.join(EXTENSION_ROOT, '_locales', 'en', 'messages.json'), 'utf8'),
    ) as Record<string, { message: string; description: string }>;
    for (const [key, entry] of Object.entries(POPUP_MESSAGES)) {
      const catalogEntry = en[entry.name];
      expect(catalogEntry, `missing _locales/en message "${entry.name}" for popup key "${key}"`).toBeDefined();
      expect(catalogEntry.message).toBe(entry.fallback);
      expect(catalogEntry.description).toBe(key);
    }
  });

  it('all popup message names are valid chrome.i18n names', () => {
    for (const { name } of Object.values(POPUP_MESSAGES)) {
      expect(name).toMatch(/^[a-zA-Z0-9_]+$/);
    }
  });
});

describe('popupMessage resolution', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('consults chrome.i18n.getMessage with the snake_case message name', () => {
    const getMessage = vi.fn(() => 'Übersetzt');
    vi.stubGlobal('chrome', { i18n: { getMessage } });
    expect(popupMessage('popupUseContainers' as PopupMessageKey)).toBe('Übersetzt');
    expect(getMessage).toHaveBeenCalledWith('popup_use_containers');
  });

  it('falls back to the en string when getMessage returns empty (missing locale entry)', () => {
    stubGetMessage(() => '');
    expect(popupMessage('popupUseContainers')).toBe('Use Firefox container accounts');
  });

  it('falls back to the en string when chrome.i18n is unavailable', () => {
    vi.stubGlobal('chrome', {});
    expect(popupMessage('popupUseContainers')).toBe('Use Firefox container accounts');
  });

  it('falls back to the en string when getMessage throws', () => {
    stubGetMessage(() => {
      throw new Error('no extension context');
    });
    expect(popupMessage('popupUseContainers')).toBe('Use Firefox container accounts');
  });
});
