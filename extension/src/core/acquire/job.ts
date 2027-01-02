// filepath: extension/src/core/acquire/job.ts
/**
 * ============================================================================
 * JOB — the new download engine's pure job lifecycle
 * ============================================================================
 *
 * Every download is one DownloadJob that lives in storage (the job store is
 * the source of truth, not the service worker's memory). Every browser event,
 * alarm tick and page verdict is an event fed to nextJob, which returns the
 * new job plus effects for the shell to carry out. Same input, same output:
 * no clock, no randomness, no timers here (the shell passes `now` and the
 * jittered retry delay in).
 *
 *   queued ──admitted──▶ starting ──started──▶ running ──completed──▶ done
 *     ▲                     │                    │
 *     │                start-failed        interrupted / html / stalled
 *     │                     ▼                    ▼
 *     └──retry-due── waiting-retry ◀─────── (transient)      failed
 *     └──────────────── next account / scan link ◀─ (page verdict)
 *
 * Compared with the old engine:
 *   - a "file" is checked on every completion, reconciled ones included;
 *   - an HTML page is sorted (quota, virus scan, sign-in, no access, gone)
 *     before any account sweep, so the user gets the real reason;
 *   - retries and deadlines are data (retryAt, deadlineAt), so an alarm can
 *     pick them up after the worker restarts.
 */

import type {
  DownloadAsk,
  DownloadJob,
  EngineStatus,
  FailureKind,
  JobAsker,
  JobPhase,
  RefusalReason,
  ResolvedTarget,
  SavedItemFacts,
} from '../../contracts/download';
import type { PageVerdict } from './page-sort';
import { isTransientInterrupt, VERDICT_CODE } from './failure-copy';
import { isTruncated, looksLikeHtml, wantsHtml } from './saved-item';
import { attemptUrl, withAccountIfMissing } from './resolve-target';

/** Accounts the sweep may try, in order (Google allows up to 10 sign-ins). */
export const ACCOUNT_CANDIDATES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
/** A start that never answers fails after this long. */
export const START_TIMEOUT_MS = 15_000;
/** A transfer with no progress for this long counts as stalled. */
export const STALL_TIMEOUT_MS = 150_000;
/** Total attempts for transient failures (first try included). */
export const MAX_ATTEMPTS = 3;
/**
 * A saved job older than this is not picked up again after a worker restart:
 * the click behind it is stale, and a file must not appear hours later.
 */
export const MAX_JOB_AGE_MS = 2 * 60 * 60 * 1000;
/** Wait before the single restart of a start the browser refused. */
export const REFUSED_RESTART_MS = 1_000;

export type JobEvent =
  | { type: 'join'; asker: JobAsker }
  | { type: 'admitted' }
  | { type: 'started'; downloadId: number }
  | { type: 'start-failed'; reason: 'refused' | 'timeout'; why?: RefusalReason }
  | { type: 'progress'; received: number; total?: number }
  | { type: 'completed'; item: SavedItemFacts | null }
  /** `looked`: the page was really fetched, so a fetch can test accounts. */
  | { type: 'page-sorted'; verdict: PageVerdict; looked?: boolean }
  | { type: 'interrupted'; error: string; canResume: boolean; retryDelayMs: number }
  | { type: 'tick'; retryDelayMs: number }
  | { type: 'resume-failed' }
  | { type: 'cancel' };

export type JobEffect =
  | { type: 'report'; status: EngineStatus }
  | { type: 'discard'; downloadId: number }
  | { type: 'resume'; downloadId: number }
  /** Fetch the attempt URL once and feed back a page-sorted event. */
  | { type: 'sort-page'; url: string }
  /** The job reached an end: write history, analytics, counters. */
  | { type: 'settled'; outcome: 'done' | 'failed' | 'cancelled' };

export interface JobStep {
  job: DownloadJob;
  effects: JobEffect[];
}

export interface NewJobInput {
  id: string;
  ask: DownloadAsk;
  target: ResolvedTarget;
  fileKey: string;
  filename: string;
  now: number;
}

/** A fresh job, queued under the account the page was using. */
export function createJob(input: NewJobInput): DownloadJob {
  const account = input.target.source === 'direct' ? null : input.target.startAccount;
  return {
    id: input.id,
    fileKey: input.fileKey,
    ask: input.ask,
    askers: [{ requestId: input.ask.requestId, tabId: input.ask.tabId, via: input.ask.via }],
    target: input.target,
    filename: input.filename,
    phase: 'queued',
    account,
    triedAccounts: [],
    retries: 0,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export function isActive(job: DownloadJob): boolean {
  return job.phase !== 'done' && job.phase !== 'failed' && job.phase !== 'cancelled';
}

/** True when the job holds one of the scheduler's slots. */
export function holdsSlot(job: DownloadJob): boolean {
  return job.phase === 'starting' || job.phase === 'running';
}

function nextAccount(job: DownloadJob): number | null {
  const tried = new Set(job.triedAccounts);
  for (const candidate of ACCOUNT_CANDIDATES) if (!tried.has(candidate)) return candidate;
  return null;
}

function step(job: DownloadJob, now: number, patch: Partial<DownloadJob>, effects: JobEffect[] = []): JobStep {
  return { job: { ...job, ...patch, updatedAt: now }, effects };
}

function fail(job: DownloadJob, now: number, failure: FailureKind, errorCode: string): JobStep {
  return step(
    job,
    now,
    {
      phase: 'failed',
      failure,
      errorCode,
      deadlineAt: undefined,
      retryAt: undefined,
      downloadId: undefined,
    },
    [
      { type: 'report', status: { kind: 'failed', failure } },
      { type: 'settled', outcome: 'failed' },
    ],
  );
}

/**
 * Move to the next signed-in account, or fail with the first account's reason.
 *
 * When the page could be fetched, the next account is tested the same way,
 * off screen. Starting a browser download per account showed the user up to
 * ten downloads of one file. Without a fetch (a Firefox container), a real
 * start is the only test there is.
 */
function tryNextAccountOr(job: DownloadJob, now: number, reason: FailureKind, looked: boolean): JobStep {
  if (job.target.source === 'direct') return fail(job, now, 'sign-in', 'HTML_RESPONSE');
  const firstReason = job.firstReason ?? reason;
  const tried = [...new Set([...job.triedAccounts, job.account ?? 0])];
  const next = nextAccount({ ...job, triedAccounts: tried });
  if (next === null) return fail(job, now, firstReason, VERDICT_CODE[firstReason]);
  const moved: Partial<DownloadJob> = {
    account: next,
    triedAccounts: tried,
    firstReason,
    downloadId: undefined,
    overrideUrl: undefined,
  };
  const trying: JobEffect = { type: 'report', status: { kind: 'trying', note: 'account' } };
  if (!looked) return step(job, now, { ...moved, phase: 'queued', deadlineAt: undefined }, [trying]);
  return step(job, now, { ...moved, phase: 'running', probing: true, deadlineAt: now + START_TIMEOUT_MS }, [
    ...(job.probing ? [] : [trying]),
    { type: 'sort-page', url: lastUrl({ ...job, ...moved }) },
  ]);
}

/** A transient failure: wait and retry, or settle once attempts run out. */
function retryOrFail(
  job: DownloadJob,
  now: number,
  delayMs: number,
  failure: FailureKind,
  errorCode: string,
  extra: JobEffect[] = [],
): JobStep {
  if (job.retries + 1 >= MAX_ATTEMPTS) {
    const failed = fail(job, now, failure, errorCode);
    return { job: failed.job, effects: [...extra, ...failed.effects] };
  }
  return step(
    job,
    now,
    {
      phase: 'waiting-retry',
      retries: job.retries + 1,
      retryAt: now + Math.max(0, delayMs),
      deadlineAt: undefined,
      downloadId: undefined,
    },
    [...extra, { type: 'report', status: { kind: 'trying', note: 'retry' } }],
  );
}

function onCompleted(job: DownloadJob, now: number, item: SavedItemFacts | null): JobStep {
  const downloadId = job.downloadId;
  const drop: JobEffect[] = downloadId !== undefined ? [{ type: 'discard', downloadId }] : [];
  if (item && looksLikeHtml(item) && !wantsHtml(job)) {
    // A page, not the file: drop it and ask what kind of page it was.
    return step(
      job,
      now,
      { phase: 'running', downloadId: undefined, deadlineAt: now + START_TIMEOUT_MS },
      [...drop, { type: 'sort-page', url: lastUrl(job) }],
    );
  }
  if (item && isTruncated(item)) {
    return retryOrFail(job, now, 0, 'truncated', 'SIZE_MISMATCH', drop);
  }
  return step(
    job,
    now,
    { phase: 'done', savedAs: item?.filename, deadlineAt: undefined, receivedBytes: item?.bytesReceived },
    [
      { type: 'report', status: { kind: 'done', savedAs: item?.filename } },
      { type: 'settled', outcome: 'done' },
    ],
  );
}

/** The URL the current attempt uses (also the page to sort on failure). */
export function lastUrl(job: DownloadJob): string {
  return job.overrideUrl ?? attemptUrl(job.target, job.account);
}

function onVerdict(before: DownloadJob, now: number, verdict: PageVerdict, looked: boolean): JobStep {
  if (verdict.retrySameAccount && before.probing) {
    // This account can open the file: now start the one real download.
    return step(before, now, { phase: 'queued', probing: undefined, deadlineAt: undefined });
  }
  if (verdict.tryNextAccount) {
    return tryNextAccountOr(before, now, verdict.kind, looked);
  }
  const job = before.probing ? { ...before, probing: undefined } : before;
  if (verdict.kind === 'virus-scan' && verdict.retryUrl && !job.overrideUrl) {
    return step(
      job,
      now,
      // Keep the scan retry on this job's account, or rotation cannot work.
      { phase: 'queued', overrideUrl: withAccountIfMissing(verdict.retryUrl, job.target.source === 'direct' ? null : job.account), deadlineAt: undefined },
      [{ type: 'report', status: { kind: 'trying', note: 'retry' } }],
    );
  }
  if (verdict.retrySameAccount) {
    return retryOrFail(job, now, 0, 'network', 'NETWORK_FAILED');
  }
  return fail(job, now, verdict.kind, VERDICT_CODE[verdict.kind]);
}

function onInterrupted(
  job: DownloadJob,
  now: number,
  event: Extract<JobEvent, { type: 'interrupted' }>,
): JobStep {
  if (event.error === 'USER_CANCELED') {
    return step(job, now, { phase: 'cancelled', downloadId: undefined, deadlineAt: undefined }, [
      { type: 'report', status: { kind: 'cancelled' } },
      { type: 'settled', outcome: 'cancelled' },
    ]);
  }
  const forbidden = event.error === 'SERVER_FORBIDDEN' || event.error === 'ACCESS_DENIED';
  if (forbidden && job.target.source !== 'direct') {
    const drop: JobEffect[] = job.downloadId !== undefined ? [{ type: 'discard', downloadId: job.downloadId }] : [];
    return step(job, now, { downloadId: undefined, deadlineAt: now + START_TIMEOUT_MS }, [
      ...drop,
      { type: 'sort-page', url: lastUrl(job) },
    ]);
  }
  if (isTransientInterrupt(event.error)) {
    if (event.canResume && job.downloadId !== undefined && job.retries + 1 < MAX_ATTEMPTS) {
      return step(job, now, { retries: job.retries + 1, deadlineAt: now + STALL_TIMEOUT_MS }, [
        { type: 'resume', downloadId: job.downloadId },
        { type: 'report', status: { kind: 'trying', note: 'retry' } },
      ]);
    }
    return retryOrFail(job, now, event.retryDelayMs, 'network', event.error);
  }
  return fail(job, now, 'unknown', event.error || 'UNKNOWN_INTERRUPT');
}

function onTick(job: DownloadJob, now: number, retryDelayMs: number): JobStep {
  if (job.phase === 'waiting-retry' && job.retryAt !== undefined && job.retryAt <= now) {
    return step(job, now, { phase: 'queued', retryAt: undefined });
  }
  if (holdsSlot(job) && job.deadlineAt !== undefined && job.deadlineAt <= now) {
    const drop: JobEffect[] = job.downloadId !== undefined ? [{ type: 'discard', downloadId: job.downloadId }] : [];
    if (job.phase === 'starting') {
      const failed = fail(job, now, 'start-timeout', 'DOWNLOAD_START_TIMEOUT');
      return { job: failed.job, effects: [...drop, ...failed.effects] };
    }
    return retryOrFail(job, now, retryDelayMs, 'stalled', 'DOWNLOAD_STALLED', drop);
  }
  return { job, effects: [] };
}

type EventOf<T extends JobEvent['type']> = Extract<JobEvent, { type: T }>;
type Handler<T extends JobEvent['type']> = (job: DownloadJob, event: EventOf<T>, now: number) => JobStep;

const unchanged = (job: DownloadJob): JobStep => ({ job, effects: [] });

/** A handler that only acts while the job is in one phase. */
function inPhase<T extends JobEvent['type']>(phase: JobPhase, handler: Handler<T>): Handler<T> {
  return (job, event, now) => (job.phase === phase ? handler(job, event, now) : unchanged(job));
}

function onJoin(job: DownloadJob, event: EventOf<'join'>, now: number): JobStep {
  if (job.askers.some((a) => a.requestId === event.asker.requestId)) return unchanged(job);
  return step(job, now, { askers: [...job.askers, event.asker] });
}

function onAdmitted(job: DownloadJob, _event: EventOf<'admitted'>, now: number): JobStep {
  const tried =
    job.target.source === 'direct' || job.overrideUrl
      ? job.triedAccounts
      : [...new Set([...job.triedAccounts, job.account ?? 0])];
  return step(job, now, { phase: 'starting', triedAccounts: tried, deadlineAt: now + START_TIMEOUT_MS });
}

function onStarted(job: DownloadJob, event: EventOf<'started'>, now: number): JobStep {
  // A start that lands after the job moved on is a stray: drop it.
  if (job.phase !== 'starting') return { job, effects: [{ type: 'discard', downloadId: event.downloadId }] };
  return step(job, now, { phase: 'running', downloadId: event.downloadId, deadlineAt: now + STALL_TIMEOUT_MS });
}

function onStartFailed(job: DownloadJob, event: EventOf<'start-failed'>, now: number): JobStep {
  if (event.reason === 'timeout') return fail(job, now, 'start-timeout', 'DOWNLOAD_START_TIMEOUT');
  if (job.startRetried) {
    return fail(job, now, 'browser-refused', event.why ? `BROWSER_START_FAIL_${event.why}` : 'BROWSER_START_FAIL');
  }
  return step(
    job,
    now,
    {
      phase: 'waiting-retry',
      startRetried: true,
      // Only these can be about the name. For the others the name stays, also in Firefox.
      ...(event.why === 'NAME' || event.why === 'OTHER' ? { nameRefused: true } : {}),
      retryAt: now + REFUSED_RESTART_MS,
      deadlineAt: undefined,
    },
    [{ type: 'report', status: { kind: 'trying', note: 'retry' } }],
  );
}

function onProgress(job: DownloadJob, event: EventOf<'progress'>, now: number): JobStep {
  const total = event.total ?? job.totalBytes;
  const effects: JobEffect[] =
    total && total > 0 ? [{ type: 'report', status: { kind: 'progress', received: event.received, total } }] : [];
  return step(job, now, { receivedBytes: event.received, totalBytes: total, deadlineAt: now + STALL_TIMEOUT_MS }, effects);
}

function onCancel(job: DownloadJob, _event: EventOf<'cancel'>, now: number): JobStep {
  const drop: JobEffect[] = job.downloadId !== undefined ? [{ type: 'discard', downloadId: job.downloadId }] : [];
  return step(job, now, { phase: 'cancelled', downloadId: undefined, deadlineAt: undefined, retryAt: undefined }, [
    ...drop,
    { type: 'report', status: { kind: 'cancelled' } },
    { type: 'settled', outcome: 'cancelled' },
  ]);
}

const HANDLERS: { [T in JobEvent['type']]: Handler<T> } = {
  join: onJoin,
  admitted: inPhase('queued', onAdmitted),
  started: onStarted,
  'start-failed': inPhase('starting', onStartFailed),
  progress: inPhase('running', onProgress),
  completed: inPhase('running', (job, event, now) => onCompleted(job, now, event.item)),
  'page-sorted': (job, event, now) => onVerdict(job, now, event.verdict, event.looked === true),
  interrupted: inPhase('running', (job, event, now) => onInterrupted(job, now, event)),
  'resume-failed': inPhase('running', (job, _event, now) => retryOrFail(job, now, 0, 'network', 'NETWORK_FAILED')),
  tick: (job, event, now) => onTick(job, now, event.retryDelayMs),
  cancel: onCancel,
};

/** The one transition function. Ended jobs ignore every event. */
export function nextJob(job: DownloadJob, event: JobEvent, now: number): JobStep {
  if (!isActive(job)) return unchanged(job);
  const handler = HANDLERS[event.type] as Handler<JobEvent['type']>;
  return handler(job, event, now);
}
