import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingDownload } from '../entrypoints/background/types';

function makePending(overrides: Partial<PendingDownload> = {}): PendingDownload {
  return {
    requestId: 'req-persist-test',
    startTime: Date.now(),
    originalUrl: 'https://example.com/file.pdf',
    baseUrl: 'https://example.com/file.pdf',
    isDrive: false,
    attemptedAuthUsers: [],
    isCancelled: false,
    ...overrides,
  };
}

type StorageMap = Record<string, unknown>;

/** Callback-style chrome.storage.local mock (pattern: analytics-storage.test.ts). */
function installStorageMock(data: StorageMap = {}) {
  const calls = { get: 0, set: 0, failSet: false };
  const chromeAny = (globalThis as { chrome?: unknown }).chrome as Record<string, any>;
  if (!chromeAny) throw new Error('chrome global missing in test setup');
  vi.spyOn(chromeAny.storage.local, 'get').mockImplementation(
    (keys: any, callback: any) => {
      calls.get += 1;
      const keyList = Array.isArray(keys) ? keys : [keys];
      const result: StorageMap = {};
      for (const key of keyList) {
        if (typeof key === 'string' && key in data) result[key] = data[key];
      }
      callback(result);
    }
  );
  vi.spyOn(chromeAny.storage.local, 'set').mockImplementation(
    (items: any, callback?: any) => {
      calls.set += 1;
      if (calls.failSet) {
        chromeAny.runtime.lastError = { message: 'quota exceeded' };
        callback?.();
        chromeAny.runtime.lastError = undefined;
        return;
      }
      Object.assign(data, items);
      callback?.();
    }
  );
  return { data, calls };
}

async function loadPersistenceModule() {
  vi.resetModules();
  return import('../entrypoints/background/job-persistence');
}

describe('job persistence (bead 0h4d.1.1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('createStoragePersistence upserts on register and bind, drops on unregister', async () => {
    const mod = await loadPersistenceModule();
    const { data, calls } = installStorageMock();
    const listener = mod.createStoragePersistence();

    const p = makePending({ requestId: 'req-1' });
    listener.onRegister?.(p);
    listener.onBind?.(makePending({ requestId: 'req-1', currentDownloadId: 7 }));
    await mod.pendingJobsIdle();
    let stored = data.cqd_pending_jobs_v1 as Record<string, PendingDownload>;
    expect(calls.set).toBe(2);
    expect(stored['req-1'].currentDownloadId).toBe(7);

    listener.onUnregister?.('req-1');
    await mod.pendingJobsIdle();
    stored = data.cqd_pending_jobs_v1 as Record<string, PendingDownload>;
    expect(stored['req-1']).toBeUndefined();
  });

  it('storage set failures never throw (best-effort mirror)', async () => {
    const mod = await loadPersistenceModule();
    const { calls } = installStorageMock();
    calls.failSet = true;
    const listener = mod.createStoragePersistence();
    expect(() => listener.onRegister?.(makePending())).not.toThrow();
    await mod.pendingJobsIdle();
    expect(calls.set).toBe(1);
  });

  it('registry listener hook: register/bind/unregister notify, throw-safe, detachable', async () => {
    vi.resetModules();
    const state = await import('../entrypoints/background/state');
    const events: string[] = [];
    state.setRegistryListener({
      onRegister: () => events.push('register'),
      onBind: () => events.push('bind'),
      onUnregister: () => {
        events.push('unregister');
        throw new Error('listener boom');
      },
    });

    const p = makePending({ requestId: 'req-hook' });
    state.registerPending(p);
    expect(state.bindDownloadId(p, 42)).toBe(true);
    state.unregisterPending(p);
    expect(events).toEqual(['register', 'bind', 'unregister']);
    // throwing listener must not have broken registry cleanup
    expect(state.isRegistered('req-hook')).toBe(false);

    state.setRegistryListener(null);
    const p2 = makePending({ requestId: 'req-hook-2' });
    expect(() => state.registerPending(p2)).not.toThrow();
    state.unregisterPending(p2);
    expect(events).toEqual(['register', 'bind', 'unregister']);
  });

  it('reconcile: in-progress download is rebound into the registry', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-live': makePending({ requestId: 'req-live', currentDownloadId: 11 }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 11, state: 'in_progress' }]));
    const result = await mod.reconcilePersistedJobs({ search });
    expect(result).toEqual({ rebound: 1, dropped: 0 });

    // same module instance as the persistence module (no resetModules):
    const state = await import('../entrypoints/background/state');
    expect(state.getPendingByRequestId('req-live')).toBeDefined();
    expect(state.getPendingByDownloadId(11)?.requestId).toBe('req-live');
    state.unregisterPending(state.getPendingByRequestId('req-live')!);
  });

  it('reconcile: interrupted, never-started, stale, and malformed records drop', async () => {
    const mod = await loadPersistenceModule();
    const now = Date.now();
    const { data } = installStorageMock({
      cqd_pending_jobs_v1: {
        'req-interrupted': makePending({ requestId: 'req-interrupted', currentDownloadId: 21, startTime: now }),
        'req-nostart': makePending({ requestId: 'req-nostart', startTime: now }),
        'req-stale': makePending({ requestId: 'req-stale', currentDownloadId: 22, startTime: now - 11 * 60 * 1000 }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 21, state: 'interrupted' }]));
    const result = await mod.reconcilePersistedJobs({ search, now: () => now });
    expect(result).toEqual({ rebound: 0, dropped: 3 });
    expect(Object.keys(data.cqd_pending_jobs_v1 as object)).toHaveLength(0);
  });

  it('reconcile: missing download (browser lost it) drops the record', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-gone': makePending({ requestId: 'req-gone', currentDownloadId: 99 }),
      },
    });
    const search = vi.fn((_q, cb) => cb([]));
    const result = await mod.reconcilePersistedJobs({ search });
    expect(result).toEqual({ rebound: 0, dropped: 1 });
  });

  it('reconcile: empty storage is a clean no-op and never throws', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock();
    await expect(mod.reconcilePersistedJobs({ search: vi.fn() })).resolves.toEqual({
      rebound: 0,
      dropped: 0,
    });
  });

  // --- real-life edge cases ---

  it('reconcile: corrupt record shapes drop without throwing', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-ok': makePending({ requestId: 'req-ok', currentDownloadId: 31 }),
        garbage: 'not-an-object',
        stale: 42,
        broken: null,
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 31, state: 'in_progress' }]));
    const result = await mod.reconcilePersistedJobs({ search });
    expect(result).toEqual({ rebound: 1, dropped: 3 });
  });

  it('reconcile: concurrent same-URL jobs all rebound (parallel downloads)', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-a': makePending({ requestId: 'req-a', currentDownloadId: 41, baseUrl: 'https://x/f.pdf' }),
        'req-b': makePending({ requestId: 'req-b', currentDownloadId: 42, baseUrl: 'https://x/f.pdf' }),
      },
    });
    const search = vi.fn((_q, cb) =>
      cb([
        { id: 41, state: 'in_progress' },
        { id: 42, state: 'in_progress' },
      ])
    );
    const result = await mod.reconcilePersistedJobs({ search });
    expect(result).toEqual({ rebound: 2, dropped: 0 });

    const state = await import('../entrypoints/background/state');
    expect(state.getPendingByDownloadId(41)?.requestId).toBe('req-a');
    expect(state.getPendingByDownloadId(42)?.requestId).toBe('req-b');
    expect(state.getUnclaimedPendingByUrl('https://x/f.pdf')).toBeUndefined();
    for (const p of [state.getPendingByRequestId('req-a')!, state.getPendingByRequestId('req-b')!]) {
      state.unregisterPending(p);
    }
  });

  it('reconcile: authuser sweep state survives a restart (no infinite re-sweep)', async () => {
    const mod = await loadPersistenceModule();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-sweep': makePending({
          requestId: 'req-sweep',
          currentDownloadId: 51,
          attemptedAuthUsers: [0, 1, 2],
          currentAuthUser: 3,
          initialAuthUser: 0,
        }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 51, state: 'in_progress' }]));
    await mod.reconcilePersistedJobs({ search });

    const state = await import('../entrypoints/background/state');
    const rebound = state.getPendingByRequestId('req-sweep')!;
    expect(rebound.attemptedAuthUsers).toEqual([0, 1, 2]);
    expect(rebound.currentAuthUser).toBe(3);
    state.unregisterPending(rebound);
  });

  it('reconcile: TTL boundary is exclusive (age == TTL still reconciles, +1ms drops)', async () => {
    const mod = await loadPersistenceModule();
    const now = Date.now();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-edge': makePending({ requestId: 'req-edge', currentDownloadId: 61, startTime: now - (10 * 60 * 1000) }),
        'req-over': makePending({ requestId: 'req-over', currentDownloadId: 62, startTime: now - (10 * 60 * 1000 + 1) }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 61, state: 'in_progress' }]));
    const result = await mod.reconcilePersistedJobs({ search, now: () => now });
    expect(result).toEqual({ rebound: 1, dropped: 1 });
  });

  it('reconcile: stall deadline re-arms after rebind (restart at 140s still times out at 150s)', async () => {
    vi.useFakeTimers();
    const mod = await loadPersistenceModule();
    const state = await import('../entrypoints/background/state');
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-stall': makePending({ requestId: 'req-stall', currentDownloadId: 71, startTime: Date.now() }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 71, state: 'in_progress' }]));
    await mod.reconcilePersistedJobs({ search });

    const expired: string[] = [];
    state.setPendingExpiredHook((p) => expired.push(p.requestId));
    try {
      await vi.advanceTimersByTimeAsync(150_000);
      expect(expired).toContain('req-stall');
    } finally {
      state.setPendingExpiredHook(null);
      const p = state.getPendingByRequestId('req-stall');
      if (p) state.unregisterPending(p);
    }
  });

  it('reconcile: storage write failure at the end still resolves honestly', async () => {
    const mod = await loadPersistenceModule();
    const { calls } = installStorageMock({
      cqd_pending_jobs_v1: {
        'req-x': makePending({ requestId: 'req-x', startTime: 0 }),
      },
    });
    calls.failSet = true;
    await expect(mod.reconcilePersistedJobs({ search: vi.fn() })).resolves.toEqual({
      rebound: 0,
      dropped: 1,
    });
  });

  it('reconcile: large mixed batch counts exactly', async () => {
    const mod = await loadPersistenceModule();
    const now = Date.now();
    const jobs: Record<string, PendingDownload> = {};
    for (let i = 0; i < 30; i += 1) {
      jobs[`live-${i}`] = makePending({ requestId: `live-${i}`, currentDownloadId: 100 + i, startTime: now });
    }
    for (let i = 0; i < 20; i += 1) {
      jobs[`dead-${i}`] = makePending({ requestId: `dead-${i}`, startTime: now - 11 * 60 * 1000 });
    }
    installStorageMock({ cqd_pending_jobs_v1: jobs });
    const search = vi.fn((_q, cb) =>
      cb(Array.from({ length: 30 }, (_, i) => ({ id: 100 + i, state: 'in_progress' })))
    );
    const result = await mod.reconcilePersistedJobs({ search, now: () => now });
    expect(result).toEqual({ rebound: 30, dropped: 20 });
  });

  it('wiring: live state registry mirrors through the real listener', async () => {
    const mod = await loadPersistenceModule();
    const state = await import('../entrypoints/background/state');
    const { data } = installStorageMock();
    state.setRegistryListener(mod.createStoragePersistence());

    const p = makePending({ requestId: 'req-live-wire' });
    state.registerPending(p);
    await mod.pendingJobsIdle();
    expect((data.cqd_pending_jobs_v1 as Record<string, unknown>)['req-live-wire']).toBeDefined();

    state.bindDownloadId(p, 91);
    await mod.pendingJobsIdle();
    expect(((data.cqd_pending_jobs_v1 as Record<string, PendingDownload>)['req-live-wire']).currentDownloadId).toBe(91);

    state.unregisterPending(p);
    await mod.pendingJobsIdle();
    expect((data.cqd_pending_jobs_v1 as Record<string, unknown>)['req-live-wire']).toBeUndefined();
    state.setRegistryListener(null);
  });

  it('plan R3: a queued request older than the TTL still re-enters the queue', async () => {
    const mod = await loadPersistenceModule();
    const now = Date.now();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-queued': makePending({ requestId: 'req-queued', startTime: now - 30 * 60 * 1000 }),
        'req-ancient': makePending({ requestId: 'req-ancient', startTime: now - 3 * 60 * 60 * 1000 }),
      },
    });
    const onRequeue = vi.fn();
    const result = await mod.reconcilePersistedJobs({ search: vi.fn(), now: () => now, onRequeue });
    expect(onRequeue).toHaveBeenCalledTimes(1);
    expect(onRequeue.mock.calls[0][0].requestId).toBe('req-queued');
    expect(result).toEqual({ rebound: 1, dropped: 1 });
  });

  it('race: reconcile + listener + fresh click never lose rows (async storage)', async () => {
    const mod = await loadPersistenceModule();
    const state = await import('../entrypoints/background/state');
    const now = Date.now();
    const data: StorageMap = {
      cqd_pending_jobs_v1: {
        'req-A': makePending({ requestId: 'req-A', startTime: now }),
        'req-B': makePending({ requestId: 'req-B', startTime: now }),
        'req-D': makePending({ requestId: 'req-D', currentDownloadId: 5, startTime: now }),
        'req-E': makePending({ requestId: 'req-E', currentDownloadId: 6, startTime: now }),
      },
    };
    // Async chrome.storage.local: every get/set resolves after a real delay.
    const chromeAny = (globalThis as { chrome?: unknown }).chrome as Record<string, any>;
    const delay = (fn: () => void) => setTimeout(fn, 5);
    vi.spyOn(chromeAny.storage.local, 'get').mockImplementation((key: any, cb: any) => {
      delay(() => cb({ [key]: structuredClone(data[key]) }));
    });
    vi.spyOn(chromeAny.storage.local, 'set').mockImplementation((items: any, cb?: any) => {
      const copy = structuredClone(items);
      delay(() => {
        Object.assign(data, copy);
        cb?.();
      });
    });
    state.setRegistryListener(mod.createStoragePersistence());

    const reconciling = mod.reconcilePersistedJobs({
      // D is live at once; the slow, interrupted E keeps reconcile open while the
      // listener writes, so reconcile's final snapshot write lands last
      search: vi.fn((q: { id?: number }, cb: (items: Array<{ id: number; state?: string }>) => void) => {
        if (q.id === 5) cb([{ id: 5, state: 'in_progress' }]);
        else setTimeout(() => cb([{ id: 6, state: 'interrupted' }]), 30);
      }),
      now: () => now,
      // host re-registers queued records (restartPending) while reconcile runs
      onRequeue: (pending) => state.registerPending(pending),
    });
    // a fresh click lands before reconcile's read resolves
    state.registerPending(makePending({ requestId: 'req-C', startTime: now }));
    await reconciling;
    await new Promise((r) => setTimeout(r, 100));

    expect(Object.keys(data.cqd_pending_jobs_v1 as object).sort()).toEqual(['req-A', 'req-B', 'req-C', 'req-D']);
    state.setRegistryListener(null);
    for (const id of ['req-A', 'req-B', 'req-C', 'req-D']) {
      const p = state.getPendingByRequestId(id);
      if (p) state.unregisterPending(p);
    }
  });

  it('hang: a storage set that never calls back does not block later writes', async () => {
    vi.useFakeTimers();
    const mod = await loadPersistenceModule();
    const data: StorageMap = {};
    const chromeAny = (globalThis as { chrome?: unknown }).chrome as Record<string, any>;
    let hangNext = true;
    vi.spyOn(chromeAny.storage.local, 'get').mockImplementation((key: any, cb: any) => {
      cb({ [key]: structuredClone(data[key]) });
    });
    vi.spyOn(chromeAny.storage.local, 'set').mockImplementation((items: any, cb?: any) => {
      if (hangNext) {
        hangNext = false; // the first write never calls back
        return;
      }
      Object.assign(data, structuredClone(items));
      cb?.();
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const listener = mod.createStoragePersistence();

    listener.onRegister?.(makePending({ requestId: 'req-hung' }));
    listener.onRegister?.(makePending({ requestId: 'req-after' }));
    await vi.advanceTimersByTimeAsync(5_000);
    await mod.pendingJobsIdle();

    expect((data.cqd_pending_jobs_v1 as Record<string, unknown>)['req-after']).toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });

  it('plan R3: a long transfer with recent activity is not dropped as stale', async () => {
    const mod = await loadPersistenceModule();
    const now = Date.now();
    installStorageMock({
      cqd_pending_jobs_v1: {
        'req-long': makePending({
          requestId: 'req-long',
          currentDownloadId: 71,
          startTime: now - 40 * 60 * 1000,
          lastActivityAt: now - 5000,
        }),
      },
    });
    const search = vi.fn((_q, cb) => cb([{ id: 71, state: 'in_progress' }]));
    const result = await mod.reconcilePersistedJobs({ search, now: () => now });
    expect(result).toEqual({ rebound: 1, dropped: 0 });
  });

  it('never re-queues a request whose saved row cannot be removed', async () => {
    const mod = await loadPersistenceModule();
    const { calls } = installStorageMock({
      cqd_pending_jobs_v1: { 'req-stuck': makePending({ requestId: 'req-stuck' }) },
    });
    calls.failSet = true;
    const onRequeue = vi.fn();
    for (let boot = 0; boot < 5; boot += 1) await mod.reconcilePersistedJobs({ onRequeue });
    expect(onRequeue).not.toHaveBeenCalled();
  });

  it('gives up on a request after three worker restarts', async () => {
    const mod = await loadPersistenceModule();
    const { data } = installStorageMock({
      cqd_pending_jobs_v1: { 'req-crash': makePending({ requestId: 'req-crash' }) },
    });
    // The host saves the row again each time, as registerPending does.
    const onRequeue = vi.fn((pending: PendingDownload) => {
      data.cqd_pending_jobs_v1 = { [pending.requestId]: pending };
    });
    for (let boot = 0; boot < 10; boot += 1) await mod.reconcilePersistedJobs({ onRequeue });
    expect(onRequeue).toHaveBeenCalledTimes(3);
    expect(data.cqd_pending_jobs_v1).toEqual({});
  });
});

