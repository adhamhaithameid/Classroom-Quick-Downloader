import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The page scripts of the archived Legacy engine: docs/engine/ARCHIVED_ENGINES.md */
export const ARCHIVED_PAGE_SCRIPTS = ['comment_frame', 'edited_frame', 'download_all'];

const CONSOLE_CALL = /\bconsole\s*(?:\?\.|\.)\s*(?:log|info|debug|warn|error|trace|table|group|dir)\b/;

/** What must never reach a user: text in the console, and archived engines. */
export function shippedBuildFaults(outDir: string, files: string[]): string[] {
  const faults: string[] = [];
  for (const file of files) {
    if (ARCHIVED_PAGE_SCRIPTS.some((name) => file === `content-scripts/${name}.js`)) faults.push(`${file}: archived engine`);
    const call = file.endsWith('.js') && CONSOLE_CALL.exec(readFileSync(join(outDir, file), 'utf8'));
    if (call) faults.push(`${file}: writes to the console (${call[0]})`);
  }
  return faults;
}
