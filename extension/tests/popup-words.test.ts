// filepath: extension/tests/popup-words.test.ts
/** The popup speaks the language of the user's Classroom, and every language is complete. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EN_CLONE_LOCALES } from '../entrypoints/content/translations/completeness';
import { TRANSLATIONS } from '../entrypoints/content/i18n';
import { intlTag, isRtl, levelName, loadWords, popupLanguage, say } from '../entrypoints/popup/words';
import { MILESTONE_LADDER } from '../src/history/download-stats';
import { languages, problemsOf, readWords } from '../tools/check-popup-words.mjs';

const english = readWords('en');

describe('the files', () => {
  it('has each language of the page buttons, without the ones that Google serves in English', () => {
    // Cherokee waits for a person who speaks it: the draft had wrong meanings.
    const wanted = Object.keys(TRANSLATIONS).filter((tag) => tag !== 'en' && tag !== 'chr' && !EN_CLONE_LOCALES.includes(tag));
    expect(languages()).toEqual(wanted.sort());
  });

  it.each(languages())('is complete: %s', (language) => {
    const words = readWords(language);
    expect(problemsOf(words, english)).toEqual([]);
    const names = words.levels as string[];
    expect(new Set(names).size).toBe(MILESTONE_LADDER.length);
    // The chalk gets smaller for a long name. Past this it is too small to read.
    expect(Math.max(...names.map((name) => [...name].length)), names.join()).toBeLessThanOrEqual(30);
  });

  it('finds what is wrong in a file', () => {
    const { share, ...rest } = english;
    expect(share).toBe('Share');
    expect(problemsOf({ ...rest, extra: 'x', fileToLevel: 'no hole', levels: ['a'], open: ' ', off: 'x ' }, english)).toEqual(
      expect.arrayContaining(['unknown key extra', 'share: no text', 'fileToLevel: needs {level}', 'levels: 1 texts, not 20', 'open: no text', 'off: space at an end', 'emptyText: still English']),
    );
  });
});

describe('the language', () => {
  let state: object | undefined;
  let asked: string[];
  beforeEach(() => {
    [state, asked] = [undefined, []];
    vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ cqd_language_state: state }) } } });
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      const file = path.resolve(__dirname, '..', 'public', `.${url}`);
      return { ok: true, json: async () => JSON.parse(readFileSync(file, 'utf8')) };
    });
  });
  afterEach(async () => {
    await loadWords(['en']);
    vi.unstubAllGlobals();
  });

  it('is the one of Classroom, before the one of the browser', async () => {
    state = { mode: 'auto', detectedLang: 'ar', cachedPageLang: 'ar' };
    await loadWords(['fr-FR', 'en']);
    expect([popupLanguage(), isRtl(), document.documentElement.dir, document.documentElement.lang]).toEqual(['ar', true, 'rtl', 'ar']);
    expect(say('share')).toBe(readWords('ar').share);
    expect(levelName(1)).toBe((readWords('ar').levels as string[])[0]);
  });

  it('is the one of the browser before the first visit to Classroom', async () => {
    state = { mode: 'auto', detectedLang: 'en', cachedPageLang: '' };
    await loadWords(['xx', 'pt-BR', 'fr']);
    expect([popupLanguage(), isRtl(), document.documentElement.dir]).toEqual(['pt', false, 'ltr']);
  });

  it.each([
    [['en-GB', 'fr']],
    [['tlh']],
    [[]],
  ])('is English for %j', async (browser) => {
    await loadWords(browser);
    expect([popupLanguage(), say('share')]).toEqual(['en', 'Share']);
  });

  it('is English when the user wants that, and when the storage is broken', async () => {
    state = { mode: 'english', detectedLang: 'ar', cachedPageLang: 'ar' };
    await loadWords(['fr']);
    expect(asked).toEqual([]);
    vi.stubGlobal('chrome', undefined);
    await loadWords(['en']);
    expect(popupLanguage()).toBe('en');
  });

  it('keeps English for a text that a file does not have', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ share: 'Teilen' }) }));
    await loadWords(['de']);
    expect([say('share'), say('open')]).toEqual(['Teilen', 'Open']);
  });

  it('goes on when a file is not there', async () => {
    vi.stubGlobal('fetch', async (url: string) => (url.includes('/de.') ? { ok: true, json: async () => ({ share: 'Teilen' }) } : { ok: false }));
    await loadWords(['ak', 'de']);
    expect(popupLanguage()).toBe('de');
  });

  it('fills the holes of a text, and gives Intl only a tag that it knows', async () => {
    expect(say('filesToLevel', { count: '1,000', level: 3 })).toBe('1,000 files to Level 3');
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }));
    await loadWords(['jw']);
    expect(intlTag()).toBe('jv');
    await loadWords(['crs']);
    expect(intlTag()).toBeUndefined();
    vi.spyOn(Intl.DateTimeFormat, 'supportedLocalesOf').mockImplementation(() => {
      throw new RangeError('not a tag');
    });
    expect(intlTag()).toBeUndefined();
    vi.restoreAllMocks();
  });
});
