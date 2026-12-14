// Impact report helper: package and per-page JS metrics for one WXT build.
// usage: node docs/impact/measure-package.mjs <wxt output dir>  -> JSON metrics
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
const out = path.resolve(process.argv[2]);
const walk = (d) => readdirSync(d).flatMap((e) => { const f = path.join(d, e); return statSync(f).isDirectory() ? walk(f) : [f]; });
const files = walk(out).map((f) => ({ rel: path.relative(out, f), bytes: statSync(f).size, f }));
const gz = (f) => gzipSync(readFileSync(f), { level: 9 }).length;
const man = JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8'));
// Match pattern form: <scheme>://<host>/<path>. Compare the host part exactly.
const patternHost = (m) => (m.split('://')[1] ?? '').split('/')[0];
const cls = (man.content_scripts || []).filter((c) =>
  (c.matches || []).some((m) => patternHost(m) === 'classroom.google.com'),
);
const pageJs = [...new Set(cls.flatMap((c) => c.js || []))];
const pageCss = [...new Set(cls.flatMap((c) => c.css || []))];
const sum = (arr, k) => arr.reduce((n, x) => n + k(x), 0);
const zipPath = `/tmp/pkg-${process.pid}.zip`;
rmSync(zipPath, { force: true });
execFileSync('zip', ['-qr', '-9', zipPath, '.'], { cwd: out });
const largest = files.reduce((a, b) => (b.bytes > a.bytes ? b : a));
console.log(JSON.stringify({
  totalBytes: sum(files, (x) => x.bytes),
  fileCount: files.length,
  zipBytes: statSync(zipPath).size,
  sourceOrMapFiles: files.filter((x) => /\.(tsx?|map)$/.test(x.rel)).length,
  sourceOrMapBytes: sum(files.filter((x) => /\.(tsx?|map)$/.test(x.rel)), (x) => x.bytes),
  pngBytes: sum(files.filter((x) => /\.png$/.test(x.rel)), (x) => x.bytes),
  classroomPageScripts: pageJs.length,
  classroomPageJsBytes: sum(pageJs, (r) => statSync(path.join(out, r)).size),
  classroomPageJsGzip: sum(pageJs, (r) => gz(path.join(out, r))),
  classroomPageCssBytes: sum(pageCss, (r) => statSync(path.join(out, r)).size),
  contentScriptsGzipAll: sum(files.filter((x) => /^content-scripts\/.*\.js$/.test(x.rel)), (x) => gz(x.f)),
  largest: `${largest.rel} ${largest.bytes}`,
  popupHtmlJsCss: sum(files.filter((x) => /^(chunks\/popup|assets\/popup|popup\.html)/.test(x.rel)), (x) => x.bytes),
}, null, 1));
