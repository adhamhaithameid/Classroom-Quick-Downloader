/** The local counts must never break a download, also when the storage of the browser fails. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storageGet, storageSet } from '../entrypoints/utils/analytics/storage';

const runtime: { lastError?: { message: string } } = {};
const local = { get: vi.fn(), set: vi.fn() };

beforeEach(() => {
  delete runtime.lastError;
  vi.stubGlobal('chrome', { runtime, storage: { local } });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('storage that answers with an error', () => {
  beforeEach(() => {
    runtime.lastError = { message: 'quota' };
    local.get.mockImplementation((_keys: string[], done: (result: unknown) => void) => done({ a: 1 }));
    local.set.mockImplementation((_items: unknown, done: () => void) => done());
  });

  it('reads nothing, and says that it did not save', async () => {
    expect(await storageGet('a')).toBeUndefined();
    expect(await storageSet({ a: 1 })).toBe(false);
  });
});

describe('storage that throws or gives nothing', () => {
  it('reads nothing, and says that it did not save', async () => {
    const fail = (): never => {
      throw new Error('the extension was updated');
    };
    local.get.mockImplementation(fail);
    local.set.mockImplementation(fail);
    expect(await storageGet('a')).toBeUndefined();
    expect(await storageSet({ a: 1 })).toBe(false);
  });

  it('reads nothing from an empty answer', async () => {
    local.get.mockImplementation((_keys: string[], done: (result?: unknown) => void) => done(undefined));
    expect(await storageGet('a')).toBeUndefined();
  });
});
