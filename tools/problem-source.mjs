#!/usr/bin/env node
/**
 * Turn a line of a problem report into a line of our source.
 *
 *   git checkout v1.9.24 && pnpm install    # the version of the report
 *   node tools/problem-source.mjs "content-scripts/v2_bootstrap.js:1:2345" [firefox]
 *
 * The build is the same as the shipped one, plus source maps in a separate
 * folder that is never zipped.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';

const [lines, browser = 'chrome'] = process.argv.slice(2);
if (!lines) {
  console.error('Usage: node tools/problem-source.mjs "<file>:<line>:<column>" [chrome|firefox|edge]');
  process.exit(2);
}
const extension = path.join(import.meta.dirname, '../extension');
execFileSync('pnpm', ['exec', 'wxt', 'build', '-b', browser], {
  cwd: extension, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_ENV: 'production', CQD_SOURCE_MAPS: '1' },
});
const out = path.join(extension, '.output', `maps-${browser}`);
for (const entry of lines.split(' < ')) {
  const [, file, line, column] = /^([\w./-]+):(\d+):(\d+)$/.exec(entry.trim()) ?? [];
  if (!file || file.split('/').includes('..')) throw new Error(`not a report line: ${entry}`);
  const map = new SourceMap(JSON.parse(readFileSync(path.join(out, `${file}.map`), 'utf8')));
  const { originalSource, originalLine, originalColumn, name } = map.findEntry(line - 1, column - 1);
  const source = originalSource?.replace(/^(\.\.\/)+/, '');
  console.log(source ? `${source}:${originalLine + 1}:${originalColumn + 1}${name ? `  ${name}` : ''}` : `${entry}: no source line`);
}
