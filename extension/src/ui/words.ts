// filepath: extension/src/ui/words.ts
/**
 * WORDS: the texts of the popup and of the panels on the page. English is in the
 * bundle. Each other language is one file in public/popup-words. An extension
 * page reads it, and a Classroom page asks the background for the few that it
 * needs (pageWords), so Classroom does not load them for nothing.
 */
import english from './words-en.json';
import { expandLanguageCandidates } from '../core/i18n/resolve';
import { askRuntime } from '../shared/ask-runtime';

export type Words = typeof english;
export type Word = Exclude<keyof Words, 'levels'>;

export const ENGLISH: Words = english;
export const PAGE_WORDS = 'CQD_PAGE_WORDS';

/** A build ships the texts as a list, in the order of the English keys (wxt.config.ts). A text that is not there stays English. */
function withEnglish(texts: Partial<Words> | unknown[]): Words {
  if (!Array.isArray(texts)) return { ...english, ...texts };
  return Object.fromEntries(Object.entries(english).map(([key, text], at) => [key, texts[at] ?? text])) as Words;
}

/** The first language of the list that has a file. Never rejects. For extension pages only. */
export async function findWords(tags: readonly string[]): Promise<{ words: Words; language: string }> {
  for (const tag of new Set(tags.flatMap(expandLanguageCandidates))) {
    if (tag === 'en' || tag.startsWith('en-')) break;
    try {
      const answer = await fetch(`/popup-words/${tag}.json`);
      if (answer.ok) return { words: withEnglish((await answer.json()) as Partial<Words> | unknown[]), language: tag };
    } catch {
      // No file for this language.
    }
  }
  return { words: english, language: 'en' };
}

export const fill = (text: string, values: Record<string, string | number> = {}): string => text.replace(/\{(\w+)\}/g, (hole, name: string) => String(values[name] ?? hole));

/** The words that a Classroom page can ask for. */
const ON_PAGE = ['chooseFiles', 'images', 'other', 'filesOf', 'grades', 'post', 'topic', 'grade', 'notAllRead', 'scanAgain'] as const satisfies readonly Word[];
export type PageWord = (typeof ON_PAGE)[number];
export type PageWords = Record<PageWord, string>;

export const pickPageWords = (words: Words): PageWords => Object.fromEntries(ON_PAGE.map((key) => [key, words[key]])) as PageWords;

export const forgetPageWords = (): void => void (asked = null);

let asked: { language: string; words: Promise<PageWords> } | null = null;

/** The page words in the language of the page. English when the background gives no answer. */
export function pageWords(language = document.documentElement.lang): Promise<PageWords> {
  if (asked?.language !== language) {
    const words = askRuntime({ type: PAGE_WORDS, language }).then(
      (answer) => ({ ...pickPageWords(english), ...(answer as Partial<PageWords> | undefined) }),
      () => pickPageWords(english),
    );
    asked = { language, words };
  }
  return asked.words;
}
