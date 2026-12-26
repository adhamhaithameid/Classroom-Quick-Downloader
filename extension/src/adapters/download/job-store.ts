// filepath: extension/src/adapters/download/job-store.ts
/**
 * ============================================================================
 * JOB STORE — the new download engine's jobs, kept in storage.local
 * ============================================================================
 *
 * The store, not the worker's memory, is the source of truth: a Chrome MV3
 * service worker can stop after 30 seconds idle, and every job, retry time
 * and deadline must still be there when an alarm or a download event wakes
 * it. Reads are served from a cache loaded once per worker life; every
 * change is written through, one write at a time, so two quick changes can
 * never overwrite each other out of order.
 *
 * Ended jobs are dropped once their end has been reported (the engine calls
 * remove), so the stored list stays the set of live work.
 */

import type { DownloadJob } from '../../contracts/download';

export const JOB_STORE_KEY = 'cqd_download_jobs_v5';

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface JobStore {
  /** Load once per worker life; later calls return the cache. */
  load(): Promise<DownloadJob[]>;
  get(id: string): DownloadJob | undefined;
  all(): DownloadJob[];
  byDownloadId(downloadId: number): DownloadJob | undefined;
  /** Resolves false when storage did not take the write. */
  put(job: DownloadJob): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  /** True for a job an earlier worker life saved. */
  isRestored(id: string): boolean;
}

function isJob(value: unknown): value is DownloadJob {
  if (!value || typeof value !== 'object') return false;
  const job = value as Partial<DownloadJob>;
  return (
    typeof job.id === 'string' &&
    typeof job.phase === 'string' &&
    typeof job.filename === 'string' &&
    !!job.target &&
    !!job.ask &&
    Array.isArray(job.askers)
  );
}

export function createJobStore(storage: StorageAreaLike): JobStore {
  const jobs = new Map<string, DownloadJob>();
  let loading: Promise<DownloadJob[]> | null = null;
  let writing: Promise<void> = Promise.resolve();

  const restored = new Set<string>();

  const persist = (): Promise<boolean> => {
    writing = writing
      .catch(() => undefined)
      .then(() => storage.set({ [JOB_STORE_KEY]: [...jobs.values()] }));
    return writing.then(
      () => true,
      () => false,
    );
  };

  return {
    load() {
      loading ??= storage
        .get(JOB_STORE_KEY)
        .then((items) => {
          const stored = items?.[JOB_STORE_KEY];
          if (Array.isArray(stored)) {
            for (const value of stored) {
              // A job written while this worker was already running wins.
              if (!isJob(value) || jobs.has(value.id)) continue;
              jobs.set(value.id, value);
              restored.add(value.id);
            }
          }
          return [...jobs.values()];
        })
        .catch(() => [...jobs.values()]);
      return loading;
    },
    get: (id) => jobs.get(id),
    all: () => [...jobs.values()],
    byDownloadId(downloadId) {
      for (const job of jobs.values()) if (job.downloadId === downloadId) return job;
      return undefined;
    },
    put(job) {
      jobs.set(job.id, job);
      return persist();
    },
    remove(id) {
      if (!jobs.delete(id)) return Promise.resolve(true);
      return persist();
    },
    isRestored: (id) => restored.has(id),
  };
}
