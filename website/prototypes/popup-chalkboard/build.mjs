#!/usr/bin/env node
/** Puts the page, its script, the font, the icons and the changelog in one file: index.html. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const extension = (path) => here(`../../../extension/${path}`);
const data = (path, type) => `data:${type};base64,${readFileSync(path, 'base64')}`;
const png = (name) => data(extension(`public/icon/${name}.png`), 'image/png');
const svg = (name) => data(extension(`assets/${name}.svg`), 'image/svg+xml');
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const { version } = JSON.parse(readFileSync(extension('package.json'), 'utf8'));
const { entries } = JSON.parse(readFileSync(extension('entrypoints/utils/manual-changelog.generated.json'), 'utf8'));
const log = entries.map((e) => ({ v: e.version, d: e.date.slice(0, 10), s: escape(e.summary), a: e.added.map(escape), c: e.changed.map(escape), f: e.fixed.map(escape) }));
const images = {
  logo: png('48'), gray: png('48-gray'), logo96: png('96'), gray96: png('96-gray'), dot: png('dot/48'), success: png('fx/success-48'), error: png('fx/error-48'),
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`spin${i}`, png(`fx/spin-${i}-48`)])),
};
const copy = `<svg class='i' viewBox='0 0 24 24' style='color:var(--soft)'><rect x='9' y='9' width='11' height='11' rx='2'/><path d='M5 15V6a2 2 0 0 1 2-2h8'/></svg>`;
const stores = ['Chrome', 'Edge', 'Firefox'].map((name) => `<button class='set'><img src='${svg(name)}' width='24' height='24' alt=''><div>${name}</div>${copy}</button>`).join('');

const fill = (text, values) => Object.entries(values).reduce((done, [name, value]) => done.replaceAll(`%${name}%`, () => value), text);
const script = fill(readFileSync(here('script.js'), 'utf8'), { LOG: JSON.stringify(log).replaceAll('</', '<\\/'), IMG: JSON.stringify(images), VERSION: version });
const page = fill(readFileSync(here('page.html'), 'utf8'), {
  FONT: data(extension('assets/fonts/cabin-sketch-700.woff2'), 'font/woff2'), LOGO: png('96'), BMC: svg('bmc-logo'), STORES: stores, VERSION: version, JS: script,
});
writeFileSync(here('index.html'), page);
console.log(`index.html: ${Math.round(page.length / 1024)} KB, ${log.length} versions`);
