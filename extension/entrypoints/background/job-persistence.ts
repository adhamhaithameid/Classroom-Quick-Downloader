// filepath: extension/entrypoints/background/job-persistence.ts
/**
 * Durable mirror of the in-flight download registry (bead 0h4d.1.1).
 *
 * The authoritative registry lives in `state.ts` and is intentionally
 * dependency-free; this module attaches to it as a RegistryListener and
 * mirrors every register/bind/unregister into `chrome.storage.local` under
 * a single key. When the MV3 service worker is killed and restarted, the
 * in-memory maps are gone — `reconcilePersistedJobs()` reloads the records
 * on boot: downloads still in progress are rebound into the registry with
 * a fresh stall deadline; interrupted, missing, never-started, and stale
 * records are dropped honestly.
 *
 * Persistence is best-effort: every storage failure is logged and
 * swallowed. The in-memory registry remains the single source of truth.
 */

import type { PendingDownload } from './types';
import type { RegistryListener } from './state';
import {
  bindDownloadId,
  registerPending,
  PENDING_DOWNLOAD_TTL_MS,
} from './state';

const PENDING_JOBS_KEY = 'cqd_pending_jobs_v1';

type JobMap = Record<string, PendingDownload>;

type StorageLike = {
  get: (key: string, callback: (result: Record<string, unknown>) => void) => void;
  set: (items: Record<string, unknown>, callback?: () => void) => void;
};

type DownloadsLike = {
  search: (
    query: { id?: number },
    callback: (items: Array<{ id: number; state?: string }>) => void
  ) => void;
};

function storage(): StorageLike | null {
  const c = (globalThis as { chrome?: { storage?: { local?: StorageLike } } }).chrome;
  return c?.storage?.local ?? null;
}

function downloads(): DownloadsLike | null {
  const c = (globalThis as { chrome?: { downloads?: DownloadsLike } }).chrome;
  return c?.downloads ?? null;
}

function getJobs(): Promise<JobMap> {
  const s = storage();
  if (!s) return Promise.resolve({});
  return new Promise((resolve) => {
    try {
      s.get(PENDING_JOBS_KEY, (result) => {
        const raw = result?.[PENDING_JOBS_KEY];
        resolve(raw && typeof raw === 'object' ? (raw as JobMap) : {});
      });
    } catch (error) {
      console.warn('[cqd] job-persistence: read failed', error);
      resolve({});
    }
  });
}

function setJobs(jobs: JobMap): void {
  const s = storage();
  if (!s) return;
  try {
    s.set({ [PENDING_JOBS_KEY]: jobs }, () => {
      // best-effort: a quota or transient failure is logged, never thrown
      const err = (globalThis as { chrome?: { runtime?: { lastError?: { message?: string } } } }).chrome?.runtime?.lastError;
      if (err) console.warn('[cqd] job-persistence: write failed', err.message);
    });
  } catch (error) {
    console.warn('[cqd] job-persistence: write threw', error);
  }
}

/**
 * One serialized write chain for the mirror (bead xk4c). Two uncoordinated
 * writers (the registry listener starting from an empty map, and the
 * reconcile's stale final set) used to overwrite each other's records —
 * a register landing during the reconcile's awaits was lost, so a second
 * worker death lost that download's recovery. The chain seeds once from
 * the stored snapshot, and every writer appends a mutation onto the SAME
 * latest state.
 */
let mirrorChain: Promise<JobMap> | null = null;

function enqueueMirrorWrite(apply: (jobs: JobMap) => JobMap): void {
  if (!mirrorChain) mirrorChain = getJobs().catch(() => ({}));
  mirrorChain = mirrorChain
    .then((jobs) => {
      const next = apply(jobs);
      setJobs(next);
      return next;
    })
    .catch(() => ({}));
}

/** RegistryListener mirroring registry mutations into storage. */
export function createStoragePersistence(): RegistryListener {
  const upsert = (pending: PendingDownload): void => {
    enqueueMirrorWrite((jobs) => ({ ...jobs, [pending.requestId]: pending }));
  };
  return {
    onRegister: upsert,
    onBind: upsert,
    onUnregister: (requestId) => {
      enqueueMirrorWrite((jobs) => {
        if (!(requestId in jobs)) return jobs;
        const next = { ...jobs };
        delete next[requestId];
        return next;
      });
    },
  };
}

export type ReconcileDeps = {
  now?: () => number;
  search?: DownloadsLike['search'];
  /** Called per rebound record — the queue marks it active (0h4d.1.2). */
  onRecovered?: (requestId: string) => void;
  /**
   * D6: browser state is `complete` — the file landed while the worker was
   * dead. The host settles the pending honestly (status, history, stats).
   * Without it the record is dropped silently (the old defect).
   */
  onComplete?: (pending: PendingDownload) => void;
  /**
   * D6: the record never started (it was QUEUED when the worker died — the
   * in-memory starters died with it). The host re-registers and re-queues.
   * Without it the record is dropped silently (the old defect).
   */
  onRequeue?: (pending: PendingDownload) => void;
};

/**
 * Reload persisted job records after a worker restart and reconcile them
 * with the live browser download state. Safe to call at every boot.
 */
export async function reconcilePersistedJobs(deps: ReconcileDeps = {}): Promise<{
  rebound: number;
  dropped: number;
}> {
  const now = deps.now ?? Date.now;
  const dl = deps.search ? { search: deps.search } : downloads();
  const search = deps.search ?? dl?.search?.bind(dl);
  const jobs = await getJobs();
  let rebound = 0;
  let dropped = 0;
  // Ids this reconcile removed from the boot view (bead xk4c): the final
  // mirror write deletes exactly these from the chain's LATEST state, so
  // registrations that landed during the awaits survive.
  const removedIds = new Set<string>();
  const removeId = (requestId: string): void => {
    delete jobs[requestId];
    removedIds.add(requestId);
  };

  for (const [requestId, pending] of Object.entries(jobs)) {
    if (!pending || typeof pending !== 'object' || !pending.requestId) {
      removeId(requestId);
      dropped += 1;
      continue;
    }
    if (now() - pending.startTime > PENDING_DOWNLOAD_TTL_MS) {
      removeId(requestId);
      dropped += 1;
      continue;
    }
    if (pending.currentDownloadId == null) {
      // Never started before the worker died — it was waiting in the queue
      // whose starters are in-memory only. Re-enter the queue (D6) instead
      // of dropping the request on the floor.
      if (deps.onRequeue) {
        removeId(requestId);
        deps.onRequeue(pending);
        rebound += 1;
      } else {
        removeId(requestId);
        dropped += 1;
      }
      continue;
    }
    const item = await new Promise<{ id: number; state?: string } | undefined>((resolve) => {
      if (!search) return resolve(undefined);
      try {
        search({ id: pending.currentDownloadId }, (items) => resolve(items?.[0]));
      } catch {
        resolve(undefined);
      }
    });
    if (item && item.state === 'in_progress') {
      registerPending(pending);
      bindDownloadId(pending, pending.currentDownloadId);
      deps.onRecovered?.(requestId);
      rebound += 1;
    } else if (item && item.state === 'complete' && deps.onComplete) {
      // D6: the file landed while the worker was dead. Settle honestly —
      // the host reports success and records history; the mirror row goes.
      removeId(requestId);
      deps.onComplete(pending);
      dropped += 1;
    } else {
      // interrupted, no longer known, or a complete with no settle host.
      removeId(requestId);
      dropped += 1;
    }
  }

  // Final write through the shared chain (bead xk4c): deletions apply to
  // the chain's latest state, never over a stale boot snapshot.
  enqueueMirrorWrite((live) => {
    const next = { ...live };
    for (const requestId of removedIds) delete next[requestId];
    return next;
  });
  if (rebound + dropped > 0) {
    console.info(`[cqd] job-persistence: reconciled ${rebound} rebound, ${dropped} dropped`);
  }
  return { rebound, dropped };
}
