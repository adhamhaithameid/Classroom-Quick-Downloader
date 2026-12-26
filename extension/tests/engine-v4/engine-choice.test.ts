/** V4 is one engine from page to disk: its saves never use the classic path. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineRegistry } from '../../src/engines/engine-registry';
import { ENGINE_MODES, profileOf } from '../../src/engines/engine-profile';
import type { CQDEngine } from '../../src/engines/types';

function store(values: Record<string, unknown>) {
  (chrome as any).storage = {
    local: {
      get: vi.fn((keys: string | string[], cb?: (r: unknown) => void) => {
        const res = Object.fromEntries([keys].flat().map((k) => [k, values[k]]));
        cb?.(res);
        return Promise.resolve(res);
      }),
      set: vi.fn((_items: unknown, cb?: () => void) => {
        cb?.();
        return Promise.resolve();
      }),
    },
  };
}

describe('which engine saves files', () => {
  beforeEach(() => vi.resetModules());

  it.each([
    [{}, 'new'],
    [{ cqdV2Mode: 'v4', downloadEngine: 'classic' }, 'new'],
    [{ cqdV2Mode: 'auto', downloadEngine: 'classic' }, 'new'],
    [{ cqdV2Mode: 'v2' }, 'classic'],
    [{ cqdV2Mode: 'legacy', downloadEngine: 'classic' }, 'classic'],
    [{ cqdV2Mode: 'legacy', downloadEngine: 'new' }, 'new'],
  ])('stored %o saves with the %s engine', async (values, expected) => {
    store(values);
    const { getEngineChoice } = await import('../../entrypoints/background/download-engine/wire');
    await expect(getEngineChoice()).resolves.toBe(expected);
  });
});

describe('engine registry', () => {
  it('runs exactly one engine in every mode that does not compare two', () => {
    const registry = new EngineRegistry();
    for (const name of ['engine-v1', 'engine-v2', 'engine-v3', 'engine-v4']) {
      registry.register({ name, version: '0' } as CQDEngine);
    }
    registry.setMode('v4');
    expect(registry.getActiveEngines().map((e) => e.name)).toEqual(['engine-v4']);
    registry.setMode('v2');
    expect(registry.getActiveEngines().map((e) => e.name)).toEqual(['engine-v2']);
  });

  it('describes every mode', () => {
    for (const mode of ENGINE_MODES) expect(profileOf(mode)).toBeDefined();
  });
});
