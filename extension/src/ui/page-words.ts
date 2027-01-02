// filepath: extension/src/ui/page-words.ts
/**
 * PAGE WORDS: the few texts of words-en.json that a Classroom page shows. Each
 * one is imported by its name, so the texts of the popup stay out of the page.
 */
import { chooseFiles, images, other, filesOf, grades, post, topic, grade, notAllRead, scanAgain } from './words-en.json';
import { askRuntime } from '../shared/ask-runtime';

export const PAGE_WORDS = 'CQD_PAGE_WORDS';

export const fill = (text: string, values: Record<string, string | number> = {}): string => text.replace(/\{(\w+)\}/g, (hole, name: string) => String(values[name] ?? hole));

/** The words that a Classroom page can ask for. */
const ENGLISH_ON_PAGE = {
  chooseFiles,
  images,
  other,
  filesOf,
  grades,
  post,
  topic,
  grade,
  notAllRead,
  scanAgain,
};
export type PageWord = keyof typeof ENGLISH_ON_PAGE;
export type PageWords = Record<PageWord, string>;

export const pickPageWords = (words: PageWords): PageWords =>
  Object.fromEntries(Object.keys(ENGLISH_ON_PAGE).map((key) => [key, words[key as PageWord]])) as PageWords;

export const forgetPageWords = (): void => void (asked = null);

let asked: { language: string; words: Promise<PageWords> } | null = null;

/** The page words in the language of the page. English when the background gives no answer. */
export function pageWords(language = document.documentElement.lang): Promise<PageWords> {
  if (asked?.language !== language) {
    const words = askRuntime({ type: PAGE_WORDS, language }).then(
      (answer) => ({ ...ENGLISH_ON_PAGE, ...(answer as Partial<PageWords> | undefined) }),
      () => ENGLISH_ON_PAGE,
    );
    asked = { language, words };
  }
  return asked.words;
}
