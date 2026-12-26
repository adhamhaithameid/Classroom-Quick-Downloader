// filepath: tests/e2e/live/lab/selfcheck.mjs
/**
 * SELF CHECK: run the lab on the Classroom simulator, where the right answer is
 * known. If this fails, no live number of the lab can be trusted.
 *
 *   node tests/e2e/live/lab/selfcheck.mjs [chrome|brave]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { OUT, REPO, launch, PROFILES } from './browsers.mjs';
import { ENGINES, measure, score, setEngine } from './matrix.mjs';

// vite comes with wxt; the repo root has no copy of its own.
const fromWxt = createRequire(createRequire(path.join(REPO, 'extension/package.json')).resolve('wxt'));
const { build } = await import(fromWxt.resolve('vite'));
const outDir = path.join(OUT, 'simulator');
await build({
  root: REPO, configFile: false, logLevel: 'error', publicDir: false,
  define: { __dirname: JSON.stringify(path.join(REPO, 'tests/simulator')) }, // proxy.ts looks for its certificates there
  build: { ssr: true, outDir, emptyOutDir: true, minify: false, rolldownOptions: { input: { proxy: path.join(REPO, 'tests/simulator/proxy.ts'), scenario: path.join(REPO, 'tests/simulator/scenario.ts') }, output: { entryFileNames: '[name].mjs' } } },
});
const { startSimulatorProxy } = await import(path.join(outDir, 'proxy.mjs'));
const { createScenario, streamPath, drive } = await import(path.join(outDir, 'scenario.mjs'));

const browser = process.argv[2] ?? 'chrome';
const proxy = await startSimulatorProxy(createScenario({
  locale: 'en', dir: 'ltr', theme: 'light', initialPath: streamPath(),
  routes: [{ path: streamPath(), kind: 'stream', posts: [
    { id: 'two-files', body: 'Week 1', attachments: [drive('fileaaaaaaaaaaaaaaaaaaaa1', 'a.pdf'), drive('fileaaaaaaaaaaaaaaaaaaaa2', 'b.pdf')], comments: 3 },
    { id: 'edited', body: 'Week 2', attachments: [drive('fileaaaaaaaaaaaaaaaaaaaa3', 'c.pdf')], edited: { diff: 2, date: 'Dec 20' } },
    { id: 'plain', body: 'No files' },
  ] }],
}));
fs.rmSync(path.join(PROFILES, 'selfcheck'), { recursive: true, force: true });
const driver = await launch(browser, { profile: 'selfcheck', proxy: proxy.url });
try {
  for (const engine of Object.keys(ENGINES)) {
    await setEngine(driver, engine);
    const m = await measure(driver, `https://classroom.google.com${streamPath()}`, { minMs: 3000 });
    const s = score(m.snapshot);
    console.log(engine.padEnd(7), JSON.stringify(s), 'functions', Object.keys(m.fired).length, 'logs', m.logs.length, 'first button', Math.round(m.snapshot.ms.firstButton ?? -1));
    if (process.env.LAB_VERBOSE) console.log(JSON.stringify(m.snapshot, null, 1), m.logs.slice(0, 12));
    assert.equal(s.cards, 3, 'the probe must see 3 file cards');
    assert.equal(s.comments, 1, 'the probe must see 1 post with comments');
    assert.equal(s.edited, 1, 'the probe must see 1 edited post');
    assert.ok(Object.keys(m.fired).length > 50, 'the function trace must not be empty');
  }
  console.log('self check: pass');
} finally {
  await driver.close();
  await proxy.close();
}
