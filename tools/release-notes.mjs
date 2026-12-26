// filepath: tools/release-notes.mjs
/** Print the notes of one version for its GitHub release: node tools/release-notes.mjs 1.9.27 */
import { readFileSync } from 'node:fs';

/** The user changelog first; versions before it are only in CHANGELOG.md. */
export function releaseNotes(version, read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) {
  const id = version.replace(/^v/, '');
  for (const [file, heading] of [
    ['data/changelog/extension-changelog.manual.md', `v${id}`],
    ['CHANGELOG.md', `[${id}]`],
  ]) {
    const entry = `\n${read(file)}`.split('\n## ').find((part) => part.split(/\s/, 1)[0] === heading);
    const notes = entry?.slice(entry.indexOf('\n')).replace('### Summary\n', '').trim();
    if (notes) return notes;
  }
  throw new Error(`no changelog entry for ${version}`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) console.log(releaseNotes(process.argv[2]));
