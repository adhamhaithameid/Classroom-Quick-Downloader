/**
 * Engine V2 benchmarks: full scan, rescan and one-post mutation on a
 * synthetic stream built from the sanitized Classroom fixtures.
 *
 * Run: pnpm -C extension exec vitest bench --run tests/bench
 *
 * Numbers come from jsdom, which is several times slower than a real
 * browser. Compare runs on the same machine; do not read them as browser ms.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, test, vi } from 'vitest';
import { EngineV2 } from '../../src/engines/v2/engine-v2';
import { engineRegistry } from '../../src/engines/engine-registry';
import type { ViewKind } from '../../src/engines/types';

// tests/setup.ts turns on fake timers; tinybench needs the real clock.
vi.useRealTimers();

const FIXTURES = [
  'stream-flagged-post-en.html',
  'mixed-links-post-en.html',
  'classwork-material-post-en.html',
  'rtl-flagged-post-ar.html',
].map((f) => readFileSync(resolve(__dirname, '../fixtures/classroom', f), 'utf8'));

/** One stream of `n` posts. Each clone gets its own post id and file ids. */
export function buildStream(n: number): string {
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    parts.push(
      FIXTURES[i % FIXTURES.length]!
        .replace(/fixture-stream-(?:ar-)?\d+/g, `bench-post-${i}`)
        .replace(/FIXTURE_([A-Z_]+)PLACEHOLDER(_[A-Z])?/g, (_m, a, b) => `B${i}${a}${b ?? ''}`.replace(/_/g, 'x')),
    );
  }
  return `<main id="bench-root">${parts.join('\n')}</main>`;
}

const aborted = (): AbortSignal => {
  const c = new AbortController();
  c.abort(); // skip waitForContentReady (same idiom as the engine tests)
  return c.signal;
};

function freshEngine(): EngineV2 {
  const engine = new EngineV2();
  void engine.init('stream' as ViewKind, aborted());
  return engine;
}

const RUNS = { time: 0, iterations: 5, warmupIterations: 1, warmupTime: 0 };

function openStream(html: string): EngineV2 {
  engineRegistry.setMode('v2');
  document.body.innerHTML = html;
  const engine = freshEngine();
  engine.fullScan();
  return engine;
}

for (const n of [20, 100]) {
  const html = buildStream(n);

  describe(`EngineV2, ${n} posts`, () => {
    test('cold full scan (fresh DOM + engine)', async ({ bench }) => {
      engineRegistry.setMode('v2');
      await bench('cold full scan', () => {
        document.body.innerHTML = html;
        const engine = freshEngine();
        engine.fullScan();
        engine.destroy();
      }).run(RUNS);
    });

    test('warm rescan (nothing changed)', async ({ bench }) => {
      const engine = openStream(html);
      await bench('warm rescan', () => engine.fullScan()).run(RUNS);
      engine.destroy();
    });

    test('one post added (mutation path)', async ({ bench }) => {
      const engine = openStream(html);
      let k = 0;
      await bench('one post added', () => {
        const root = document.getElementById('bench-root')!;
        const tpl = document.createElement('template');
        tpl.innerHTML = buildStream(1).replace(/bench-post-0/g, `bench-new-${k++}`);
        const post = tpl.content.querySelector('[data-stream-item-id]') as HTMLElement;
        root.appendChild(post);
        engine.handleMutations([
          {
            type: 'childList',
            target: root,
            addedNodes: [post] as unknown as NodeList,
            removedNodes: [] as unknown as NodeList,
          } as unknown as MutationRecord,
        ]);
      }).run(RUNS);
      engine.destroy();
    });
  });
}
