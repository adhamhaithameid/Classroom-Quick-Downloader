// filepath: extension/tests/fakes/fake-job-store.ts
/**
 * JobStore fake: the real store over an in-memory storage area, so tests
 * keep the real load/put/remove rules without chrome.storage. Share one
 * `memoryStorage` between two stores to model a worker restart.
 */
import { createJobStore, type JobStore, type StorageAreaLike } from '../../src/adapters/download/job-store';

export interface MemoryStorage extends StorageAreaLike {
  /** What the area holds, as JSON round-tripped (like the real thing). */
  data: Record<string, unknown>;
}

export function memoryStorage(seed: Record<string, unknown> = {}): MemoryStorage {
  const data: Record<string, unknown> = { ...seed };
  return {
    data,
    get: async (key) => ({ [key]: data[key] }),
    set: async (items) => {
      Object.assign(data, JSON.parse(JSON.stringify(items)));
    },
  };
}

export function createFakeJobStore(storage: MemoryStorage = memoryStorage()): JobStore {
  return createJobStore(storage);
}
