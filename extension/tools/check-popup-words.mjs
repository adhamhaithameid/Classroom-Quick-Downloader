// filepath: extension/tools/check-popup-words.mjs
/**
 * Checks the popup words of each language against English: the same keys, the
 * same {placeholders}, 20 level names, and no English text left over.
 * Usage: node tools/check-popup-words.mjs [language...]
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const WORDS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'popup-words');
const ENGLISH = path.join(WORDS_DIR, '..', '..', 'entrypoints', 'popup', 'words-en.json');
export const readWords = (language) => JSON.parse(readFileSync(language === 'en' ? ENGLISH : path.join(WORDS_DIR, `${language}.json`), 'utf8'));
export const languages = () => readdirSync(WORDS_DIR).map((file) => path.basename(file, '.json')).sort();

const holes = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();

export function problemsOf(words, english) {
  const problems = [];
  const keys = Object.keys(english);
  for (const key of Object.keys(words)) if (!keys.includes(key)) problems.push(`unknown key ${key}`);
  for (const key of keys) {
    const [mine, theirs] = [words[key], english[key]].map((value) => (Array.isArray(value) ? value : [value]));
    if (mine.length !== theirs.length) problems.push(`${key}: ${mine.length} texts, not ${theirs.length}`);
    theirs.forEach((text, i) => {
      if (typeof mine[i] !== 'string' || !mine[i].trim()) problems.push(`${key}: no text`);
      else if (mine[i] !== mine[i].trim()) problems.push(`${key}: space at an end`);
      else if (holes(mine[i]) !== holes(text)) problems.push(`${key}: needs ${holes(text) || 'no placeholder'}`);
      // A short word can be the same in two languages. A sentence cannot.
      else if (words !== english && mine[i] === text && text.split(' ').length > 3) problems.push(`${key}: still English`);
    });
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const english = readWords('en');
  let bad = 0;
  for (const language of process.argv.length > 2 ? process.argv.slice(2) : languages()) {
    let problems;
    try {
      problems = problemsOf(language === 'en' ? english : readWords(language), english);
    } catch (error) {
      problems = [error.message];
    }
    for (const problem of problems) console.error(`${language}: ${problem}`);
    bad += problems.length;
  }
  console.log(bad ? `${bad} problems` : 'all words OK');
  process.exitCode = bad ? 1 : 0;
}
