/**
 * Plan P2 (details pages do not wait the full 5 s for a wrapper they never
 * render) and P4 (a post element without data-stream-item-id keeps one id).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineV2, readySelectorFor } from '../src/engines/v2/engine-v2';
import { engineRegistry } from '../src/engines/engine-registry';
import type { ViewKind } from '../src/engines/types';

describe('ready selector per view (plan P2)', () => {
  it('stream-like views wait for a post wrapper', () => {
    expect(readySelectorFor('stream' as ViewKind)).toBe('[data-stream-item-id]');
    expect(readySelectorFor(null)).toBe('[data-stream-item-id]');
  });

  it('a details page with a file anchor starts its first scan at once', async () => {
    document.body.innerHTML =
      '<main><a href="https://drive.google.com/file/d/abcdefghijklmnopqrstu/view">a.pdf</a></main>';
    engineRegistry.setMode('v2');
    const engine = new EngineV2();
    const started = Date.now();
    await engine.init('assignment_details' as ViewKind, new AbortController().signal);
    expect(Date.now() - started).toBeLessThan(1000);
    engine.destroy();
    engineRegistry.setMode('shadow');
  });

  it('details views also accept a file anchor', () => {
    for (const view of ['assignment_details', 'material_details', 'announcement_detail']) {
      const selector = readySelectorFor(view as ViewKind);
      document.body.innerHTML = '<a href="https://drive.google.com/file/d/abc/view">a.pdf</a>';
      expect(document.querySelector(selector)).not.toBeNull();
    }
  });
});

describe('fallback post ids (plan P4)', () => {
  let engine: EngineV2;

  beforeEach(() => {
    document.body.innerHTML = '';
    engine = new EngineV2();
    engineRegistry.setMode('v2');
  });

  afterEach(() => {
    engine.destroy();
    engineRegistry.setMode('shadow');
  });

  it('gives one element the same id on every scan', () => {
    const controller = new AbortController();
    controller.abort();
    engine.init('stream' as ViewKind, controller.signal);
    const ingest = (el: HTMLElement): string =>
      (engine as unknown as { ingestPost: (e: HTMLElement) => string }).ingestPost(el);

    const card = document.createElement('div');
    document.body.appendChild(card);
    const other = document.createElement('div');
    document.body.appendChild(other);

    const first = ingest(card);
    expect(ingest(card)).toBe(first);
    expect(ingest(card)).toBe(first);
    expect(ingest(other)).not.toBe(first);
    expect(first.startsWith('v2-fallback-')).toBe(true);
  });
});
