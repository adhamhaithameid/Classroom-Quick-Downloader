// filepath: extension/entrypoints/popup/words.ts
/**
 * POPUP WORDS: every text of the popup, in the language of the user's Classroom
 * (docs/TWO_LANGUAGE_SIGNALS.md). The files are in src/ui/words.ts.
 */
import { fill } from '../../src/ui/page-words';
import { ENGLISH, findWords, type Word, type Words } from '../../src/ui/words';

export type { Word };

const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ckb', 'yi', 'sd']);

let words: Words = ENGLISH;
let language = 'en';

export const popupLanguage = (): string => language;
export const isRtl = (): boolean => RTL.has(language);

/** The text for a key, with its {placeholders} filled. */
export function say(key: Word, values: Record<string, string | number> = {}): string {
  return fill(words[key], values);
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

/** The language that the user picked, or the one that Classroom had last. The page writes it (language-controller.ts). */
async function classroomLanguage(): Promise<string> {
  const stored = (await chrome.storage.local.get(['cqd_language_state', 'language'])) as { cqd_language_state?: LanguageState; language?: string };
  if (stored.language) return stored.language;
  const state = stored.cqd_language_state;
  if (state?.mode === 'english') return 'en';
  return state?.cachedPageLang ? (state.detectedLang ?? '') : '';
}

/** Classroom first, then the browser, then English. Never rejects. */
export async function loadWords(browser: readonly string[] = navigator.languages): Promise<void> {
  const classroom = await classroomLanguage().catch(() => '');
  ({ words, language } = await findWords([classroom, ...browser]));
  document.documentElement.lang = language;
  document.documentElement.dir = isRtl() ? 'rtl' : 'ltr';
}
