// filepath: extension/entrypoints/background/download-engine/engine.ts
/**
 * ============================================================================
 * DOWNLOAD ENGINE — the shell that runs the new engine's pure parts
 * ============================================================================
 *
 * The flow for every ask (Download, Download All, student work, history):
 *
 *   1 ask arrives          → resolveTarget (Drive bytes, Docs export, direct)
 *   2 same file in flight? → join that job instead of a second transfer
 *   3 name it once         → finalFileName (template, course, type, extension)
 *   4 store the job        → JobStore (storage.local, survives worker stops)
 *   5 plan starts          → planSchedule (3 at once, spaced starts)
 *   6 start it             → SavePort (Chromium or Gecko adapter)
 *   7 watch it             → downloads events + a progress poll + deadlines
 *   8 check the result     → HTML page? sortFailurePage; short file? retry
 *   9 report               → every asker, the popup, history and stats
 *
 * Every change goes through nextJob and is applied one at a time (serial),
 * so a download event and an alarm can never update the same job at once.
 * This file only wires; decisions live in src/core.
 */

import type {
  DownloadAsk,
  DownloadJob,
  EngineStatus,
  JobAsker,
  RefusalReason,
  SavePort,
} from '../../../src/contracts/download';
import type { JobStore } from '../../../src/adapters/download/job-store';
import { fileKeyOf, resolveTarget } from '../../../src/core/acquire/resolve-target';
import { baseFileName, finalFileName, withResponseExtension } from '../../../src/core/name/final-name';
import { fileNameExtension } from '../../../src/core/name/verify';
import {
  createJob,
  holdsSlot,
  isActive,
  lastUrl,
  MAX_JOB_AGE_MS,
  nextJob,
  type JobEffect,
  type JobEvent,
} from '../../../src/core/acquire/job';
import { DEFAULT_SLOTS, planSchedule } from '../../../src/core/acquire/schedule';
import { extForMime } from '../url-helpers';
import { sortFailurePage, type PageFacts } from '../../../src/core/acquire/page-sort';

/** How often running transfers are polled for progress while awake. */
export const PROGRESS_POLL_MS = 1_000;

export interface EngineDeps {
  store: JobStore;
  save: SavePort;
  now(): number;
  newId(): string;
  /** Current naming template ('' = flat). */
  template(): string;
  /** The user's folder inside Downloads ('' = Downloads itself). */
  folder?(): string;
  /** Google files as PDF, not as Office files. */
  asPdf?(): boolean;
  /** Transfers at the same time. */
  slots?(): number;
  /** Shared download URL check (v2 download-validator). */
  isAllowedUrl(url: string): boolean;
  /** Fetch the attempt URL once to see what page Drive served. */
  fetchPage(url: string, cookieStoreId?: string): Promise<PageFacts | null>;
  /** Jittered backoff for the given retry number (1-based). */
  retryDelay(retryNumber: number): number;
  /** The popup's pause switch. */
  isPaused(): boolean;
  /** Tell one asker how its job is going. */
  report(job: DownloadJob, asker: JobAsker, status: EngineStatus): void;
  /** A job ended: history, analytics, counters, icon. */
  onSettled(job: DownloadJob, outcome: 'done' | 'failed' | 'cancelled'): void;
  /** The browser refused a start. The second try can still save the file. */
  onRefused?(why: RefusalReason): void;
  /** Ask to be woken (tick) at this time; undefined = nothing to wait for. */
  wake(at: number | undefined): void;
  /** The set of live jobs changed (popup queue view, toolbar icon). */
  onChange?(): void;
}

export interface AskResult {
  accepted: boolean;
  joined?: boolean;
  errorCode?: string;
}

/** A downloads.onChanged delta, as much of it as the engine reads. */
export interface DownloadDelta {
  id: number;
  state?: { current?: string };
  error?: { current?: string };
}

export interface DownloadEngine {
  ask(ask: DownloadAsk): Promise<AskResult>;
  cancel(requestId: string): Promise<boolean>;
  hasRequest(requestId: string): boolean;
  onDownloadChanged(delta: DownloadDelta): Promise<void>;
  tick(): Promise<void>;
  /** Start-up: load jobs and settle what happened while the worker slept. */
  recover(): Promise<void>;
  /** Chromium naming hook: the name for a download of ours, else undefined. */
  nameFor(item: { id: number; url?: string; finalUrl?: string; mime?: string }): string | undefined;
  liveJobs(): DownloadJob[];
}

export function createDownloadEngine(deps: EngineDeps): DownloadEngine {
  const { store, save } = deps;
  let chain: Promise<void> = Promise.resolve();
  let lastStartAt = 0;
  let renderIndex = 0;
  /** Starts whose download id is not known yet (Chromium names by URL). */
  const startingUrls = new Map<string, string>();

  /** Run one change at a time, in arrival order. */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work, work);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const runEffects = async (job: DownloadJob, effects: JobEffect[]): Promise<void> => {
    for (const effect of effects) {
      switch (effect.type) {
        case 'report':
          for (const asker of job.askers) {
            try {
              deps.report(job, asker, effect.status);
            } catch {
              // One closed tab must not stop the others hearing.
            }
          }
          break;
        case 'discard':
          void save.discard(effect.downloadId);
          break;
        case 'resume':
          void save.resume(effect.downloadId).then((ok) => {
            if (!ok) void serial(() => apply(job.id, { type: 'resume-failed' }));
          });
          break;
        case 'sort-page':
          void deps
            .fetchPage(effect.url, job.ask.cookieStoreId)
            .catch(() => null)
            .then((facts) =>
              serial(() =>
                apply(job.id, { type: 'page-sorted', verdict: sortFailurePage(facts ?? {}), looked: facts !== null }),
              ),
            )
            // A probe that found the right account leaves the job queued.
            .then(pump);
          break;
        case 'settled':
          try {
            deps.onSettled(job, effect.outcome);
          } catch {
            // Bookkeeping must never break the engine.
          }
          break;
      }
    }
  };

  /** Drop a saved job without a start. Its buttons hear that it failed. */
  const abandon = async (job: DownloadJob): Promise<undefined> => {
    for (const asker of job.askers) {
      try {
        deps.report({ ...job, errorCode: 'DOWNLOAD_STALLED' }, asker, { kind: 'failed', failure: 'stalled' });
      } catch {
        // A closed tab has nothing to hear.
      }
    }
    await store.remove(job.id);
    deps.onChange?.();
    return undefined;
  };

  /** Feed one event to one job, store the result, carry out its effects. */
  const apply = async (jobId: string, event: JobEvent): Promise<DownloadJob | undefined> => {
    const job = store.get(jobId);
    if (!job) return undefined;
    const { job: next, effects } = nextJob(job, event, deps.now());
    if (next === job && effects.length === 0) return job;
    const saved = await store.put(next);
    if (event.type === 'admitted' && !saved && store.isRestored(jobId)) {
      // Storage still holds the job as not started, so the next worker would
      // start it again, and the one after that. Do not start it at all.
      return abandon(next);
    }
    await runEffects(next, effects);
    if (!isActive(next)) await store.remove(next.id);
    if (next.phase !== job.phase) deps.onChange?.();
    return next;
  };

  /** On a tick, pass on bytes the browser saved since the last event. */
  const pollProgress = async (job: DownloadJob): Promise<void> => {
    if (job.phase !== 'running' || job.downloadId === undefined) return;
    const facts = await save.read(job.downloadId);
    const received = facts?.bytesReceived ?? 0;
    if (facts?.state !== 'in_progress' || received <= (job.receivedBytes ?? 0)) return;
    await apply(job.id, { type: 'progress', received, total: facts.totalBytes });
  };

  /**
   * The name for the start. After a refusal the file matters more than its
   * name: Chromium asks nameFor later and keeps the name of the server when it
   * does not like ours. Firefox never asks, so it gets a plain name.
   */
  const startName = (job: DownloadJob): string | undefined => {
    if (!job.nameRefused) return job.filename;
    return save.capabilities.determiningFilename ? undefined : baseFileName({ ext: fileNameExtension(job.filename) ?? undefined });
  };

  const startTransfer = async (job: DownloadJob): Promise<void> => {
    const url = lastUrl(job);
    startingUrls.set(url, job.id);
    const result = await save.start({ url, filename: startName(job), cookieStoreId: job.ask.cookieStoreId });
    if (!result.ok && result.reason === 'refused' && result.why) deps.onRefused?.(result.why);
    await serial(async () => {
      if (!result.ok) {
        startingUrls.delete(url);
        await apply(job.id, {
          type: 'start-failed',
          reason: result.reason,
          why: result.reason === 'refused' ? result.why : undefined,
        });
        return;
      }
      // Chrome asks for the name by URL until the ID is stored, and this wait
      // in line can be long: forget the address only after that.
      const started = await apply(job.id, { type: 'started', downloadId: result.downloadId }).finally(() =>
        startingUrls.delete(url),
      );
      // Cancelled while the browser still decided: the job is gone, so stop the file here.
      if (!started) void save.discard(result.downloadId);
      if (started?.downloadId !== result.downloadId) return;
      // A small file can finish before the start callback: read it now so
      // an event that arrived early is not lost.
      const facts = await save.read(result.downloadId);
      if (facts?.state === 'complete') {
        await apply(job.id, { type: 'completed', item: facts });
      } else if (facts?.state === 'interrupted') {
        await apply(job.id, {
          type: 'interrupted',
          error: facts.error ?? 'UNKNOWN_INTERRUPT',
          canResume: !!facts.canResume,
          retryDelayMs: deps.retryDelay(started.retries + 1),
        });
      } else if (facts?.totalBytes) {
        await apply(job.id, { type: 'progress', received: facts.bytesReceived ?? 0, total: facts.totalBytes });
      }
    });
    pump();
  };

  /** Admit what the plan allows and arm the next wake-up. */
  function pump(): void {
    void serial(async () => {
      const plan = planSchedule({ jobs: store.all(), now: deps.now(), lastStartAt, slots: deps.slots?.() });
      const admit = deps.isPaused() ? [] : plan.admit;
      for (const id of admit) {
        const admitted = await apply(id, { type: 'admitted' });
        if (admitted?.phase !== 'starting') continue;
        lastStartAt = deps.now();
        void startTransfer(admitted);
      }
      const running = store.all().some((job) => job.phase === 'running');
      const pollAt = running ? deps.now() + PROGRESS_POLL_MS : undefined;
      deps.wake(
        plan.wakeAt === undefined ? pollAt : pollAt === undefined ? plan.wakeAt : Math.min(plan.wakeAt, pollAt),
      );
    });
  }

  const findByRequest = (requestId: string): DownloadJob | undefined =>
    store.all().find((job) => isActive(job) && job.askers.some((a) => a.requestId === requestId));

  return {
    async ask(ask) {
      await store.load();
      const target = resolveTarget(ask.url, { ext: ask.ext, kind: ask.kind, asPdf: deps.asPdf?.() });
      if (!deps.isAllowedUrl(target.baseUrl)) return { accepted: false, errorCode: 'INVALID_URL' };
      const fileKey = fileKeyOf(target);
      const asker: JobAsker = { requestId: ask.requestId, tabId: ask.tabId, via: ask.via };

      const result = await serial(async (): Promise<AskResult> => {
        const same = store.all().find((job) => isActive(job) && job.fileKey === fileKey);
        if (same) {
          const joined = await apply(same.id, { type: 'join', asker });
          // A job that is only waiting sends nothing until it starts: tell
          // the new button now, so it does not look stuck.
          if (joined && (joined.phase === 'queued' || joined.phase === 'waiting-retry')) {
            deps.report(joined, asker, { kind: 'queued' });
          }
          return { accepted: true, joined: true };
        }
        renderIndex += 1;
        const filename = finalFileName({
          name: ask.name,
          ext: ask.ext,
          exportExt: target.source === 'docs' ? target.expectedExt : undefined,
          url: ask.url,
          course: ask.course,
          topic: ask.topic,
          post: ask.post,
          kind: ask.kind,
          template: deps.template(),
          folder: deps.folder?.(),
          index: renderIndex,
          now: new Date(deps.now()),
        });
        const job = createJob({ id: deps.newId(), ask, target, fileKey, filename, now: deps.now() });
        await store.put(job);
        deps.onChange?.();
        // Others ahead fill every slot (or the queue is paused): say so now,
        // so the button shows "waiting" instead of looking stuck.
        const ahead = store.all().filter((j) => j.id !== job.id && holdsSlot(j)).length;
        if (deps.isPaused() || ahead >= (deps.slots?.() ?? DEFAULT_SLOTS)) deps.report(job, asker, { kind: 'queued' });
        return { accepted: true };
      });
      pump();
      return result;
    },

    async cancel(requestId) {
      await store.load();
      return serial(async () => {
        const job = findByRequest(requestId);
        if (!job) return false;
        if (job.askers.length > 1) {
          // Others still want the file: only this asker leaves.
          const leaving = job.askers.find((a) => a.requestId === requestId);
          await store.put({ ...job, askers: job.askers.filter((a) => a.requestId !== requestId) });
          if (leaving) deps.report(job, leaving, { kind: 'cancelled' });
          return true;
        }
        await apply(job.id, { type: 'cancel' });
        pump();
        return true;
      });
    },

    hasRequest: (requestId) => !!findByRequest(requestId),

    async onDownloadChanged(delta) {
      await store.load();
      const state = delta.state?.current;
      if (state !== 'complete' && state !== 'interrupted') return;
      await serial(async () => {
        const job = store.byDownloadId(delta.id);
        if (!job) return;
        const facts = await save.read(delta.id);
        if (state === 'complete') {
          await apply(job.id, { type: 'completed', item: facts });
        } else {
          await apply(job.id, {
            type: 'interrupted',
            error: delta.error?.current ?? facts?.error ?? 'UNKNOWN_INTERRUPT',
            canResume: !!facts?.canResume,
            retryDelayMs: deps.retryDelay(job.retries + 1),
          });
        }
      });
      pump();
    },

    async tick() {
      await store.load();
      await serial(async () => {
        for (const job of store.all()) {
          if (!isActive(job)) continue;
          await pollProgress(job);
          await apply(job.id, { type: 'tick', retryDelayMs: deps.retryDelay(job.retries + 1) });
        }
      });
      pump();
    },

    async recover() {
      await store.load();
      await serial(async () => {
        for (const job of store.all()) {
          let current = job;
          if (job.phase === 'starting') {
            // The worker stopped mid-start. The browser may have begun the
            // download anyway: take that one over instead of a second start.
            const begun = await save.findStarted?.(lastUrl(job), job.updatedAt);
            const next = await apply(
              job.id,
              begun === undefined
                ? { type: 'start-failed', reason: 'refused' }
                : { type: 'started', downloadId: begun },
            );
            if (begun === undefined || !next) continue;
            current = next;
          }
          if (current.phase !== 'running') {
            if (isActive(current) && deps.now() - current.createdAt > MAX_JOB_AGE_MS) await abandon(current);
            continue;
          }
          if (current.downloadId === undefined) continue;
          const facts = await save.read(current.downloadId);
          if (!facts) {
            // Gone from the browser's list: the user cleared it, and the file
            // may well be on disk. Never download it a second time unasked.
            await apply(job.id, { type: 'cancel' });
            continue;
          }
          if (facts.state === 'in_progress') {
            // Still going: new bytes restart the stall clock, so the time the
            // worker slept is not counted as a stall. A flat transfer keeps its
            // old deadline, so repeated restarts cannot hide a real stall.
            const received = facts.bytesReceived ?? 0;
            if (received > (current.receivedBytes ?? 0)) {
              await apply(job.id, { type: 'progress', received, total: facts.totalBytes });
            }
            continue;
          }
          if (facts.state === 'complete') {
            // Checked like any other completion (the old reconcile skipped it).
            await apply(job.id, { type: 'completed', item: facts });
          } else {
            await apply(job.id, {
              type: 'interrupted',
              error: facts.error ?? 'NETWORK_FAILED',
              canResume: !!facts.canResume,
              retryDelayMs: deps.retryDelay(current.retries + 1),
            });
          }
        }
      });
      deps.onChange?.();
      pump();
    },

    nameFor(item) {
      const jobId =
        store.byDownloadId(item.id)?.id ??
        (item.url ? startingUrls.get(item.url) : undefined) ??
        (item.finalUrl ? startingUrls.get(item.finalUrl) : undefined);
      if (!jobId) return undefined;
      const job = store.get(jobId);
      if (!job) return undefined;
      return withResponseExtension(job.filename, extForMime(item.mime?.split(';')[0]));
    },

    liveJobs: () => store.all().filter(isActive),
  };
}
