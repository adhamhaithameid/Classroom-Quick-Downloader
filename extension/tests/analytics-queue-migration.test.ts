import { afterAll, beforeEach, expect, it, vi } from 'vitest';

/** First real error report (2026-12-26): DataError in the worker, 19 times on one install. */
let store: Record<string, unknown>;
beforeEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  store = {};
  (chrome.storage as any).local = {
    get: (keys: string | string[], cb: (r: Record<string, unknown>) => void) => cb(Object.fromEntries([keys].flat().map((k) => [k, store[k]]))),
    set: (values: Record<string, unknown>, cb?: () => void) => { Object.assign(store, values); cb?.(); },
  };
});

afterAll(() => { vi.useFakeTimers(); });

it('moves an old queue whose events have no id, and does not wait forever', async () => {
  const { STORAGE_KEYS } = await import('../entrypoints/utils/analytics/constants');
  const { loadQueue, saveQueue } = await import('../entrypoints/utils/analytics/storage');
  store[STORAGE_KEYS.QUEUE] = [{ status: 'success', file_type: 'pdf', timestamp: 1000 }, { status: 'fail', file_type: 'zip', timestamp: 2000 }];
  const first = await loadQueue();
  expect(first.queue).toHaveLength(2);
  expect(store[STORAGE_KEYS.QUEUE_MIGRATED]).toBe(true);
  await saveQueue(first.queue);
  const again = await loadQueue();
  expect(again.queue.map((e) => e.file_type)).toEqual(['pdf', 'zip']);
  expect(again.queue.every((e) => e.id)).toBe(true);
}, 4000);

it('keeps the queue in the old storage when the database refuses an event', async () => {
  const { STORAGE_KEYS } = await import('../entrypoints/utils/analytics/constants');
  const { saveQueue } = await import('../entrypoints/utils/analytics/storage');
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
    throw new DOMException('refused', 'DataError');
  });
  await saveQueue([{ status: 'success', file_type: 'pdf', timestamp: 1000 }] as any);
  put.mockRestore();
  expect(store[STORAGE_KEYS.QUEUE]).toMatchObject([{ file_type: 'pdf' }]);
}, 4000);
