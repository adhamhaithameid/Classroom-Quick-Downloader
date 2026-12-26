// filepath: tools/release-notes.mjs
/** Print the notes of one version for its GitHub release: node tools/release-notes.mjs 1.9.27 */
import { readFileSync } from 'node:fs';

/** The user changelog first; versions before it are only in CHANGELOG.md. */
export function releaseNotes(version, read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) {
  const id = version.replace(/^v/, '').replaceAll('.', '\\.');
  for (const [file, heading] of [
    ['data/changelog/extension-changelog.manual.md', `## v${id}`],
    ['CHANGELOG.md', `## \\[${id}\\][^\\n]*`],
  ]) {
    const found = new RegExp(`^${heading}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(read(file));
    if (found?.[1].trim()) return found[1].replace(/^### Summary\n/m, '').trim();
  }
  throw new Error(`no changelog entry for ${version}`);
}

if (process.argv[1] === new URL(import.meta.url).pathname) console.log(releaseNotes(process.argv[2]));
