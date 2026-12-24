import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MODE, readMode } from '../src/v2/orchestrator/mode-controller';
import { adoptV4Once, V4_ADOPTED_KEY } from '../src/engines/adopt-v4';

/** 'auto' picked one of several engines. V4 replaced that choice. */
function installStorage(store: Record<string, unknown>) {
  (chrome as any).storage = {
    local: {
      get: vi.fn(async (keys: string | string[]) =>
        Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, store[k]])),
      ),
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(store, items)),
      remove: vi.fn(async (key: string) => void delete store[key]),
    },
  };
  return store;
}

describe('stored engine mode', () => {
  beforeEach(() => vi.restoreAllMocks());

  it.each([undefined, 'auto', 'garbage', 7])('runs V4 for a stored %s', async (stored) => {
    installStorage(stored === undefined ? {} : { cqdV2Mode: stored });
    expect(DEFAULT_MODE).toBe('v4');
    await expect(readMode()).resolves.toBe('v4');
  });

  it.each(['v2', 'v3', 'auto', 'shadow'])('moves a stored %s to V4 once', async (stored) => {
    const store = installStorage({ cqdV2Mode: stored });
    await adoptV4Once();
    expect(store).toEqual({ [V4_ADOPTED_KEY]: true });
  });

  it('leaves legacy alone, and never undoes a later pick', async () => {
    const store = installStorage({ cqdV2Mode: 'legacy' });
    await adoptV4Once();
    expect(store.cqdV2Mode).toBe('legacy');
    store.cqdV2Mode = 'v2';
    await adoptV4Once();
    expect(store.cqdV2Mode).toBe('v2');
  });
});
