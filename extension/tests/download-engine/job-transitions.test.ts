import { describe, expect, it } from 'vitest';
import type { DownloadJob } from '../../src/contracts/download';
import { resolveTarget, fileKeyOf } from '../../src/core/acquire/resolve-target';
import {
  createJob,
  holdsSlot,
  isActive,
  lastUrl,
  nextJob,
  REFUSED_RESTART_MS,
  START_TIMEOUT_MS,
  STALL_TIMEOUT_MS,
} from '../../src/core/acquire/job';

// Exact before/after for every transition, so a changed field, code or
// effect anywhere in the reducer shows up as a failing test.

const DRIVE_URL = 'https://drive.google.com/file/d/f1/view?authuser=2';
const DIRECT_URL = 'https://example.com/files/a.pdf';

function fresh(url = DRIVE_URL, extra: Partial<DownloadJob['ask']> = {}): DownloadJob {
  const target = resolveTarget(url, { ext: 'pdf' });
  return createJob({
    id: 'job-1',
    ask: { requestId: 'r1', url, name: 'Lab', ext: 'pdf', tabId: 7, via: 'message', ...extra },
    target,
    fileKey: fileKeyOf(target),
    filename: 'Lab.pdf',
    now: 0,
  });
}

function running(extra: Partial<DownloadJob> = {}, url = DRIVE_URL): DownloadJob {
  return {
    ...fresh(url),
    phase: 'running',
    account: url === DIRECT_URL ? null : 2,
    triedAccounts: url === DIRECT_URL ? [] : [2],
    downloadId: 11,
    deadlineAt: 500,
    updatedAt: 5,
    ...extra,
  };
}

const NOW = 100;
const failedEffects = (failure: string) => [
  { type: 'report', status: { kind: 'failed', failure } },
  { type: 'settled', outcome: 'failed' },
];

describe('new engine: job creation', () => {
  it('queues a Drive job under the page account and a direct job under none', () => {
    const job = fresh();
    expect(job).toEqual({
      id: 'job-1',
      fileKey: job.fileKey,
      ask: job.ask,
      askers: [{ requestId: 'r1', tabId: 7, via: 'message' }],
      target: job.target,
      filename: 'Lab.pdf',
      phase: 'queued',
      account: 2,
      triedAccounts: [],
      retries: 0,
      createdAt: 0,
      updatedAt: 0,
    });
    expect(fresh(DIRECT_URL).account).toBeNull();
  });

  it('knows which phases are live and which hold a slot', () => {
    for (const phase of ['done', 'failed', 'cancelled'] as const) {
      expect(isActive({ ...fresh(), phase })).toBe(false);
      expect(holdsSlot({ ...fresh(), phase })).toBe(false);
    }
    for (const phase of ['queued', 'waiting-retry'] as const) {
      expect(isActive({ ...fresh(), phase })).toBe(true);
      expect(holdsSlot({ ...fresh(), phase })).toBe(false);
    }
    for (const phase of ['starting', 'running'] as const) {
      expect(isActive({ ...fresh(), phase })).toBe(true);
      expect(holdsSlot({ ...fresh(), phase })).toBe(true);
    }
  });
});

describe('new engine: start transitions', () => {
  it('admits a queued Drive job and records the account it tries', () => {
    const job = fresh();
    expect(nextJob(job, { type: 'admitted' }, NOW)).toEqual({
      job: { ...job, phase: 'starting', triedAccounts: [2], deadlineAt: NOW + START_TIMEOUT_MS, updatedAt: NOW },
      effects: [],
    });
  });

  it('admits a direct job without counting an account', () => {
    const job = fresh(DIRECT_URL);
    expect(nextJob(job, { type: 'admitted' }, NOW).job.triedAccounts).toEqual([]);
    const scan = { ...fresh(), overrideUrl: 'https://drive.usercontent.google.com/download?id=f1&confirm=t' };
    expect(nextJob(scan, { type: 'admitted' }, NOW).job.triedAccounts).toEqual([]);
  });

  it('ignores an admit for a job that is not queued', () => {
    const job = running();
    expect(nextJob(job, { type: 'admitted' }, NOW)).toEqual({ job, effects: [] });
  });

  it('marks a started job running and drops a start that arrives late', () => {
    const starting = { ...fresh(), phase: 'starting' as const, deadlineAt: 50 };
    expect(nextJob(starting, { type: 'started', downloadId: 12 }, NOW)).toEqual({
      job: { ...starting, phase: 'running', downloadId: 12, deadlineAt: NOW + STALL_TIMEOUT_MS, updatedAt: NOW },
      effects: [],
    });
    const late = running();
    expect(nextJob(late, { type: 'started', downloadId: 12 }, NOW)).toEqual({
      job: late,
      effects: [{ type: 'discard', downloadId: 12 }],
    });
  });

  it('fails a start that timed out with its own code', () => {
    const starting = { ...fresh(), phase: 'starting' as const, deadlineAt: 50 };
    expect(nextJob(starting, { type: 'start-failed', reason: 'timeout' }, NOW)).toEqual({
      job: {
        ...starting,
        phase: 'failed',
        failure: 'start-timeout',
        errorCode: 'DOWNLOAD_START_TIMEOUT',
        deadlineAt: undefined,
        updatedAt: NOW,
      },
      effects: failedEffects('start-timeout'),
    });
  });

  it('restarts a refused start once, then fails', () => {
    const starting = { ...fresh(), phase: 'starting' as const, deadlineAt: 50 };
    const first = nextJob(starting, { type: 'start-failed', reason: 'refused' }, NOW);
    expect(first).toEqual({
      job: {
        ...starting,
        phase: 'waiting-retry',
        startRetried: true,
        retryAt: NOW + REFUSED_RESTART_MS,
        deadlineAt: undefined,
        updatedAt: NOW,
      },
      effects: [{ type: 'report', status: { kind: 'trying', note: 'retry' } }],
    });
    const again = { ...first.job, phase: 'starting' as const };
    const second = nextJob(again, { type: 'start-failed', reason: 'refused' }, NOW + 1);
    expect(second.job.phase).toBe('failed');
    expect(second.job.failure).toBe('browser-refused');
    expect(second.job.errorCode).toBe('BROWSER_START_FAIL');
    expect(second.effects).toEqual(failedEffects('browser-refused'));
    expect(nextJob(running(), { type: 'start-failed', reason: 'refused' }, NOW).effects).toEqual([]);
  });
});

describe('new engine: progress, joins and cancel', () => {
  it('reports progress with a total and keeps the job alive', () => {
    const job = running({ totalBytes: 80 });
    expect(nextJob(job, { type: 'progress', received: 10 }, NOW)).toEqual({
      job: { ...job, receivedBytes: 10, totalBytes: 80, deadlineAt: NOW + STALL_TIMEOUT_MS, updatedAt: NOW },
      effects: [{ type: 'report', status: { kind: 'progress', received: 10, total: 80 } }],
    });
  });

  it('stays quiet about progress with no total, and outside a transfer', () => {
    const job = running();
    expect(nextJob(job, { type: 'progress', received: 10, total: 0 }, NOW).effects).toEqual([]);
    expect(nextJob(job, { type: 'progress', received: 10 }, NOW).effects).toEqual([]);
    const queued = fresh();
    expect(nextJob(queued, { type: 'progress', received: 10, total: 20 }, NOW)).toEqual({ job: queued, effects: [] });
  });

  it('adds a new asker once', () => {
    const job = running();
    const asker = { requestId: 'r2', tabId: 8, via: 'message' as const };
    const joined = nextJob(job, { type: 'join', asker }, NOW);
    expect(joined).toEqual({ job: { ...job, askers: [...job.askers, asker], updatedAt: NOW }, effects: [] });
    expect(nextJob(joined.job, { type: 'join', asker }, NOW + 1)).toEqual({ job: joined.job, effects: [] });
  });

  it('cancels, dropping the transfer when there is one', () => {
    const job = running({ retryAt: 9 });
    expect(nextJob(job, { type: 'cancel' }, NOW)).toEqual({
      job: { ...job, phase: 'cancelled', downloadId: undefined, deadlineAt: undefined, retryAt: undefined, updatedAt: NOW },
      effects: [
        { type: 'discard', downloadId: 11 },
        { type: 'report', status: { kind: 'cancelled' } },
        { type: 'settled', outcome: 'cancelled' },
      ],
    });
    expect(nextJob(fresh(), { type: 'cancel' }, NOW).effects[0]).toEqual({
      type: 'report',
      status: { kind: 'cancelled' },
    });
  });

  it('ignores every event once the job has ended', () => {
    const done = { ...running(), phase: 'done' as const };
    expect(nextJob(done, { type: 'cancel' }, NOW)).toEqual({ job: done, effects: [] });
    expect(nextJob(done, { type: 'tick', retryDelayMs: 0 }, NOW)).toEqual({ job: done, effects: [] });
  });
});

describe('new engine: completion', () => {
  it('finishes with the saved name and bytes', () => {
    const job = running();
    const item = { downloadId: 11, state: 'complete' as const, filename: '/d/Lab.pdf', bytesReceived: 9, totalBytes: 9 };
    expect(nextJob(job, { type: 'completed', item }, NOW)).toEqual({
      job: { ...job, phase: 'done', savedAs: '/d/Lab.pdf', deadlineAt: undefined, receivedBytes: 9, updatedAt: NOW },
      effects: [
        { type: 'report', status: { kind: 'done', savedAs: '/d/Lab.pdf' } },
        { type: 'settled', outcome: 'done' },
      ],
    });
  });

  it('sends an HTML page to be sorted, unless HTML was asked for', () => {
    const job = running();
    const page = { downloadId: 11, state: 'complete' as const, filename: '/d/Lab.htm' };
    expect(nextJob(job, { type: 'completed', item: page }, NOW)).toEqual({
      job: { ...job, downloadId: undefined, deadlineAt: NOW + START_TIMEOUT_MS, updatedAt: NOW },
      effects: [
        { type: 'discard', downloadId: 11 },
        { type: 'sort-page', url: lastUrl(job) },
      ],
    });
    const wantsPage = { ...job, ask: { ...job.ask, ext: 'HTML' } };
    expect(nextJob(wantsPage, { type: 'completed', item: page }, NOW).job.phase).toBe('done');
    const wantsKind = { ...job, ask: { ...job.ask, ext: undefined, kind: 'html' } };
    expect(nextJob(wantsKind, { type: 'completed', item: page }, NOW).job.phase).toBe('done');
  });

  it('retries a short file, but keeps one the browser decoded to full size', () => {
    const job = running();
    const short = { downloadId: 11, state: 'complete' as const, totalBytes: 100, bytesReceived: 40, fileSize: 40 };
    expect(nextJob(job, { type: 'completed', item: short }, NOW)).toEqual({
      job: {
        ...job,
        phase: 'waiting-retry',
        retries: 1,
        retryAt: NOW,
        deadlineAt: undefined,
        downloadId: undefined,
        updatedAt: NOW,
      },
      effects: [
        { type: 'discard', downloadId: 11 },
        { type: 'report', status: { kind: 'trying', note: 'retry' } },
      ],
    });
    const decoded = { ...short, fileSize: 100 };
    expect(nextJob(job, { type: 'completed', item: decoded }, NOW).job.phase).toBe('done');
    const full = { ...short, bytesReceived: 100 };
    expect(nextJob(job, { type: 'completed', item: full }, NOW).job.phase).toBe('done');
    const unknownSize = { downloadId: 11, state: 'complete' as const, bytesReceived: 40 };
    expect(nextJob(job, { type: 'completed', item: unknownSize }, NOW).job.phase).toBe('done');
  });

  it('fails a short file on the last attempt with its code', () => {
    const job = running({ retries: 2 });
    const short = { downloadId: 11, state: 'complete' as const, totalBytes: 100, bytesReceived: 40 };
    const result = nextJob(job, { type: 'completed', item: short }, NOW);
    expect(result.job.errorCode).toBe('SIZE_MISMATCH');
    expect(result.effects).toEqual([{ type: 'discard', downloadId: 11 }, ...failedEffects('truncated')]);
  });
});

describe('new engine: page verdicts', () => {
  it('follows a virus-scan link once', () => {
    const job = running({ downloadId: undefined });
    const retryUrl = 'https://drive.usercontent.google.com/download?id=f1&confirm=t';
    const verdict = { kind: 'virus-scan' as const, tryNextAccount: false, retryUrl };
    expect(nextJob(job, { type: 'page-sorted', verdict }, NOW)).toEqual({
      job: { ...job, phase: 'queued', overrideUrl: `${retryUrl}&authuser=2`, deadlineAt: undefined, updatedAt: NOW },
      effects: [{ type: 'report', status: { kind: 'trying', note: 'retry' } }],
    });
    const again = nextJob({ ...job, overrideUrl: retryUrl }, { type: 'page-sorted', verdict }, NOW);
    expect(again.job.errorCode).toBe('DRIVE_VIRUS_SCAN');
  });

  it('keeps an authuser that the scan form already names', () => {
    const retryUrl = 'https://drive.usercontent.google.com/download?id=f1&authuser=5';
    const verdict = { kind: 'virus-scan' as const, tryNextAccount: false, retryUrl };
    expect(nextJob(running(), { type: 'page-sorted', verdict }, NOW).job.overrideUrl).toBe(retryUrl);
  });

  it('moves a denied scan retry on to a new account', () => {
    const job = running({ overrideUrl: 'https://drive.usercontent.google.com/download?id=f1&authuser=2', triedAccounts: [] });
    const verdict = { kind: 'no-access' as const, tryNextAccount: true };
    const result = nextJob(job, { type: 'page-sorted', verdict }, NOW).job;
    expect(result.phase).toBe('queued');
    expect(result.account).not.toBe(job.account);
    expect(result.triedAccounts).toContain(job.account);
    expect(result.overrideUrl).toBeUndefined();
  });

  it('retries the same account as a network failure', () => {
    const job = running();
    const verdict = { kind: 'unknown' as const, tryNextAccount: false, retrySameAccount: true };
    const result = nextJob(job, { type: 'page-sorted', verdict }, NOW);
    expect(result.job.phase).toBe('waiting-retry');
    const last = nextJob(running({ retries: 2 }), { type: 'page-sorted', verdict }, NOW);
    expect(last.job).toMatchObject({ phase: 'failed', failure: 'network', errorCode: 'NETWORK_FAILED' });
  });

  it('moves on to the next account, and fails with the reason when none is left', () => {
    const job = running();
    const verdict = { kind: 'sign-in' as const, tryNextAccount: true };
    expect(nextJob(job, { type: 'page-sorted', verdict }, NOW)).toEqual({
      job: {
        ...job,
        phase: 'queued',
        account: 0,
        firstReason: 'sign-in',
        downloadId: undefined,
        deadlineAt: undefined,
        updatedAt: NOW,
      },
      effects: [{ type: 'report', status: { kind: 'trying', note: 'account' } }],
    });
    const allTried = running({ triedAccounts: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] });
    const out = nextJob(allTried, { type: 'page-sorted', verdict }, NOW);
    expect(out.job).toMatchObject({ phase: 'failed', failure: 'sign-in', errorCode: 'DRIVE_SIGN_IN' });
    const unknown = nextJob(allTried, { type: 'page-sorted', verdict: { kind: 'unknown', tryNextAccount: true } }, NOW);
    expect(unknown.job).toMatchObject({ failure: 'unknown', errorCode: 'AUTH_ALL_FAILED' });
  });

  it('fails a direct link that served a page', () => {
    const job = running({}, DIRECT_URL);
    const result = nextJob(job, { type: 'page-sorted', verdict: { kind: 'unknown', tryNextAccount: true } }, NOW);
    expect(result.job).toMatchObject({ phase: 'failed', failure: 'sign-in', errorCode: 'HTML_RESPONSE' });
    expect(result.effects).toEqual(failedEffects('sign-in'));
  });

  it('gives each final verdict its own code', () => {
    const codes = {
      quota: 'DRIVE_QUOTA',
      'no-access': 'DRIVE_NO_ACCESS',
      'not-found': 'DRIVE_NOT_FOUND',
    } as const;
    for (const [kind, code] of Object.entries(codes)) {
      const result = nextJob(running(), { type: 'page-sorted', verdict: { kind: kind as 'quota', tryNextAccount: false } }, NOW);
      expect(result.job.errorCode).toBe(code);
      expect(result.effects).toEqual(failedEffects(kind));
    }
  });
});

describe('new engine: interrupts', () => {
  const interrupt = (error: string, canResume = false) => ({
    type: 'interrupted' as const,
    error,
    canResume,
    retryDelayMs: 2_000,
  });

  it('treats a cancel in the browser as a cancel', () => {
    const job = running();
    expect(nextJob(job, interrupt('USER_CANCELED'), NOW)).toEqual({
      job: { ...job, phase: 'cancelled', downloadId: undefined, deadlineAt: undefined, updatedAt: NOW },
      effects: [
        { type: 'report', status: { kind: 'cancelled' } },
        { type: 'settled', outcome: 'cancelled' },
      ],
    });
  });

  it('sorts the page behind a forbidden Drive transfer', () => {
    const job = running();
    for (const error of ['SERVER_FORBIDDEN', 'ACCESS_DENIED']) {
      expect(nextJob(job, interrupt(error), NOW)).toEqual({
        job: { ...job, downloadId: undefined, deadlineAt: NOW + START_TIMEOUT_MS, updatedAt: NOW },
        effects: [
          { type: 'discard', downloadId: 11 },
          { type: 'sort-page', url: lastUrl(job) },
        ],
      });
    }
    const noTransfer = running({ downloadId: undefined });
    expect(nextJob(noTransfer, interrupt('SERVER_FORBIDDEN'), NOW).effects).toEqual([
      { type: 'sort-page', url: lastUrl(noTransfer) },
    ]);
  });

  it('fails a forbidden direct link instead of sorting it', () => {
    const result = nextJob(running({}, DIRECT_URL), interrupt('SERVER_FORBIDDEN'), NOW);
    expect(result.job).toMatchObject({ phase: 'failed', failure: 'unknown', errorCode: 'SERVER_FORBIDDEN' });
  });

  it('resumes in place when it can, and waits to retry when it cannot', () => {
    const job = running();
    expect(nextJob(job, interrupt('NETWORK_FAILED', true), NOW)).toEqual({
      job: { ...job, retries: 1, deadlineAt: NOW + STALL_TIMEOUT_MS, updatedAt: NOW },
      effects: [
        { type: 'resume', downloadId: 11 },
        { type: 'report', status: { kind: 'trying', note: 'retry' } },
      ],
    });
    expect(nextJob(job, interrupt('NETWORK_FAILED'), NOW).job).toMatchObject({
      phase: 'waiting-retry',
      retryAt: NOW + 2_000,
    });
    expect(nextJob(running({ downloadId: undefined }), interrupt('NETWORK_FAILED', true), NOW).job.phase).toBe(
      'waiting-retry',
    );
    const last = nextJob(running({ retries: 2 }), interrupt('NETWORK_FAILED', true), NOW);
    expect(last.job).toMatchObject({ phase: 'failed', failure: 'network', errorCode: 'NETWORK_FAILED' });
  });

  it('fails an unknown interrupt with its code, or a stand-in code', () => {
    const result = nextJob(running(), interrupt('FILE_NO_SPACE'), NOW);
    expect(result.job).toMatchObject({ failure: 'unknown', errorCode: 'FILE_NO_SPACE' });
    expect(result.effects).toEqual(failedEffects('unknown'));
    expect(nextJob(running(), interrupt(''), NOW).job.errorCode).toBe('UNKNOWN_INTERRUPT');
  });

  it('retries a resume the browser refused', () => {
    const result = nextJob(running({ retries: 2 }), { type: 'resume-failed' }, NOW);
    expect(result.job).toMatchObject({ phase: 'failed', failure: 'network', errorCode: 'NETWORK_FAILED' });
    expect(nextJob(running(), { type: 'resume-failed' }, NOW).job.phase).toBe('waiting-retry');
    const queued = fresh();
    expect(nextJob(queued, { type: 'resume-failed' }, NOW)).toEqual({ job: queued, effects: [] });
  });
});

describe('new engine: ticks', () => {
  it('requeues a retry that is due and leaves one that is not', () => {
    const waiting = { ...fresh(), phase: 'waiting-retry' as const, retryAt: NOW };
    expect(nextJob(waiting, { type: 'tick', retryDelayMs: 0 }, NOW)).toEqual({
      job: { ...waiting, phase: 'queued', retryAt: undefined, updatedAt: NOW },
      effects: [],
    });
    expect(nextJob(waiting, { type: 'tick', retryDelayMs: 0 }, NOW - 1)).toEqual({ job: waiting, effects: [] });
  });

  it('fails a start past its deadline and retries a stalled transfer', () => {
    const starting = { ...fresh(), phase: 'starting' as const, deadlineAt: NOW, downloadId: 11 };
    const timedOut = nextJob(starting, { type: 'tick', retryDelayMs: 0 }, NOW);
    expect(timedOut.job).toMatchObject({ phase: 'failed', errorCode: 'DOWNLOAD_START_TIMEOUT' });
    expect(timedOut.effects).toEqual([{ type: 'discard', downloadId: 11 }, ...failedEffects('start-timeout')]);

    const stalled = nextJob(running({ deadlineAt: NOW }), { type: 'tick', retryDelayMs: 3_000 }, NOW);
    expect(stalled.job).toMatchObject({ phase: 'waiting-retry', retryAt: NOW + 3_000, retries: 1 });
    expect(stalled.effects).toEqual([
      { type: 'discard', downloadId: 11 },
      { type: 'report', status: { kind: 'trying', note: 'retry' } },
    ]);
    const quiet = running({ deadlineAt: NOW + 1 });
    expect(nextJob(quiet, { type: 'tick', retryDelayMs: 0 }, NOW)).toEqual({ job: quiet, effects: [] });
  });
});
