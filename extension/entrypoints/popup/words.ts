// filepath: extension/entrypoints/popup/words.ts
/**
 * POPUP WORDS: every text of the popup, in the language of the user's Classroom.
 * English is in the bundle. The other languages are files in public/popup-words,
 * and only one of them loads. They stay out of the table of the page buttons,
 * which every Classroom page must load (docs/TWO_LANGUAGE_SIGNALS.md).
 */
import { expandLanguageCandidates } from '../../src/core/i18n/resolve';
import english from './words-en.json';

export type Words = typeof english;
export type Word = Exclude<keyof Words, 'levels'>;

const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ckb', 'yi', 'sd']);

let words: Words = english;
let language = 'en';

export const popupLanguage = (): string => language;
export const isRtl = (): boolean => RTL.has(language);

/** The text for a key, with its {placeholders} filled. */
export function say(key: Word, values: Record<string, string | number> = {}): string {
  return words[key].replace(/\{(\w+)\}/g, (hole, name: string) => String(values[name] ?? hole));
}

/** Level 0 has no name yet. */
export const levelName = (level: number): string => words.levels[level - 1] ?? '';

/** Joins a text and a name for a screen reader: "Cancel: notes.pdf". */
export const sayOf = (key: Word, name: string): string => `${say(key)}: ${name}`;

/** Intl does not know each of our languages, and throws on a few tags. */
export function intlTag(): string | undefined {
  const tag = language === 'jw' ? 'jv' : language;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(tag)[0];
  } catch {
    return undefined;
  }
}

interface LanguageState { mode?: string; detectedLang?: string; cachedPageLang?: string }

/** The language that Classroom had last. The page writes it (language-controller.ts). */
async function classroomLanguage(): Promise<string> {
  const stored = (await chrome.storage.local.get('cqd_language_state')) as { cqd_language_state?: LanguageState };
  const state = stored.cqd_language_state;
  if (state?.mode === 'english') return 'en';
  return state?.cachedPageLang ? (state.detectedLang ?? '') : '';
}

/** Classroom first, then the browser, then English. Never rejects. */
export async function loadWords(browser: readonly string[] = navigator.languages): Promise<void> {
  const classroom = await classroomLanguage().catch(() => '');
  [words, language] = [english, 'en'];
  for (const tag of new Set([classroom, ...browser].flatMap(expandLanguageCandidates))) {
    if (tag === 'en' || tag.startsWith('en-')) break;
    try {
      const answer = await fetch(`/popup-words/${tag}.json`);
      if (!answer.ok) continue;
      // A text that is not there stays English.
      words = { ...english, ...((await answer.json()) as Partial<Words>) };
      language = tag;
      break;
    } catch {
      // No file for this language.
    }
  }
  document.documentElement.lang = language;
  document.documentElement.dir = isRtl() ? 'rtl' : 'ltr';
}
