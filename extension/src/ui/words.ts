// filepath: extension/src/ui/words.ts
/**
 * WORDS: the texts of the popup and of the panels on the page. English is in the
 * bundle. Each other language is one file in public/popup-words. An extension
 * page reads it, and a Classroom page asks the background for the few that it
 * needs (page-words.ts), so Classroom does not load them for nothing.
 */
import english from './words-en.json';
import { expandLanguageCandidates } from '../core/i18n/resolve';

export type Words = typeof english;
export type Word = Exclude<keyof Words, 'levels'>;

export const ENGLISH: Words = english;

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
