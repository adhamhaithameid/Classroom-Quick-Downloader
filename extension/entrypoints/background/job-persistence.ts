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

import { reportProblem } from '../../src/problems/report-problem';
import type { PendingDownload } from './types';
import type { RegistryListener } from './state';
import {
  bindDownloadId,
  registerPending,
  PENDING_DOWNLOAD_TTL_MS,
  QUEUED_REQUEST_MAX_AGE_MS,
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
      reportProblem('jobs.read', error);
      resolve({});
    }
  });
}

/** Resolves false when storage did not take the write. */
function setJobs(jobs: JobMap): Promise<boolean> {
  const s = storage();
  if (!s) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      s.set({ [PENDING_JOBS_KEY]: jobs }, () => {
        // best-effort: a quota or transient failure is logged, never thrown
        const err = (globalThis as { chrome?: { runtime?: { lastError?: { message?: string } } } }).chrome?.runtime?.lastError;
        if (err) console.warn('[cqd] job-persistence: write failed', err.message);
        resolve(!err);
      });
    } catch (error) {
      console.warn('[cqd] job-persistence: write threw', error);
      reportProblem('jobs.write', error);
      resolve(false);
    }
  });
}

/** Worker restarts one waiting request may survive before it is dropped. */
const MAX_REQUEUES = 3;

/** A link whose storage callback never fires is abandoned after this long. */
const WRITE_LINK_TIMEOUT_MS = 5_000;

/**
 * The ONE write path. Every mutation (registry listener and reconcile) is
 * queued here: read current storage, apply `fn`, write. Return `null` from
 * `fn` to skip the write. No caller ever overwrites the map from a stale
 * snapshot, so concurrent writers cannot drop each other's rows.
 *
 * Each link is capped at WRITE_LINK_TIMEOUT_MS: if a storage get/set
 * callback never fires, the link resolves (and skips its write when the read
 * hung) so later writes still proceed instead of queueing forever.
 */
let writeChain: Promise<boolean> = Promise.resolve(true);
function mutateJobs(fn: (jobs: JobMap) => JobMap | null): Promise<boolean> {
  writeChain = writeChain.then(
    () =>
      new Promise<boolean>((resolve) => {
        let timedOut = false;
        let saved = false;
        const timer = setTimeout(() => {
          timedOut = true;
          console.warn('[cqd] job-persistence: storage call timed out, skipping link');
          resolve(false);
        }, WRITE_LINK_TIMEOUT_MS);
        (async () => {
          const current = await getJobs();
          if (timedOut) return;
          const next = fn(current);
          saved = next ? await setJobs(next) : true;
        })()
          .catch((error) => reportProblem('jobs.change', error))
          .finally(() => {
            clearTimeout(timer);
            resolve(saved);
          });
      })
  );
  return writeChain;
}

/**
 * Test-only: resolves once every queued write (including writes queued while
 * waiting) has settled.
 */
export async function pendingJobsIdle(): Promise<void> {
  let tail: Promise<boolean>;
  do {
    tail = writeChain;
    await tail;
  } while (tail !== writeChain);
}

const upsertJob = (pending: PendingDownload): Promise<boolean> =>
  mutateJobs((jobs) => ({ ...jobs, [pending.requestId]: pending }));

const removeJob = (requestId: string): Promise<boolean> =>
  mutateJobs((jobs) => {
    if (!(requestId in jobs)) return null;
    const next = { ...jobs };
    delete next[requestId];
    return next;
  });

/** RegistryListener mirroring registry mutations into storage. */
export function createStoragePersistence(): RegistryListener {
  return {
    onRegister: (pending) => void upsertJob(pending),
    onBind: (pending) => void upsertJob(pending),
    onUnregister: (requestId) => void removeJob(requestId),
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
  // Read the snapshot inside the write chain: every queued write has landed,
  // so a row the listener already removed is not judged a second time.
  let jobs: JobMap = {};
  await mutateJobs((current) => {
    jobs = current;
    return null;
  });
  let rebound = 0;
  let dropped = 0;

  for (const [requestId, pending] of Object.entries(jobs)) {
    if (!pending || typeof pending !== 'object' || !pending.requestId) {
      void removeJob(requestId);
      dropped += 1;
      continue;
    }
    // Plan R3: a queued request is judged by how long it has waited, an
    // admitted one by how long it has been silent, never both by arrival.
    const neverStarted = pending.currentDownloadId == null;
    const age = neverStarted
      ? now() - pending.startTime
      : now() - (pending.lastActivityAt ?? pending.startTime);
    if (age > (neverStarted ? QUEUED_REQUEST_MAX_AGE_MS : PENDING_DOWNLOAD_TTL_MS)) {
      void removeJob(requestId);
      dropped += 1;
      continue;
    }
    if (pending.currentDownloadId == null) {
      // Never started before the worker died — it was waiting in the queue
      // whose starters are in-memory only. Re-enter the queue (D6) instead
      // of dropping the request on the floor.
      // Queue the row removal BEFORE the host callback so a re-register
      // (listener upsert) lands after it on the same chain.
      // The removal must be on disk first. If storage refuses it (full), the
      // row survives and every worker start would download the file again.
      const removed = await removeJob(requestId);
      const requeues = (pending.requeues ?? 0) + 1;
      if (removed && requeues <= MAX_REQUEUES && deps.onRequeue) {
        deps.onRequeue({ ...pending, requeues });
        rebound += 1;
      } else {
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
      void removeJob(requestId);
      deps.onComplete(pending);
      dropped += 1;
    } else {
      // interrupted, no longer known, or a complete with no settle host.
      void removeJob(requestId);
      dropped += 1;
    }
  }

  await writeChain;
  if (rebound + dropped > 0) {
    console.info(`[cqd] job-persistence: reconciled ${rebound} rebound, ${dropped} dropped`);
  }
  return { rebound, dropped };
}
