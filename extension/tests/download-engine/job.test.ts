import { describe, expect, it } from 'vitest';
import type { DownloadJob } from '../../src/contracts/download';
import { resolveTarget, fileKeyOf } from '../../src/core/acquire/resolve-target';
import {
  createJob,
  lastUrl,
  nextJob,
  MAX_ATTEMPTS,
  START_TIMEOUT_MS,
  STALL_TIMEOUT_MS,
  type JobEvent,
} from '../../src/core/acquire/job';

function driveJob(url = 'https://drive.google.com/file/d/f1/view?authuser=0'): DownloadJob {
  const target = resolveTarget(url, { ext: 'pdf' });
  return createJob({
    id: 'job-1',
    ask: { requestId: 'r1', url, name: 'Lab', ext: 'pdf', tabId: 7, via: 'message' },
    target,
    fileKey: fileKeyOf(target),
    filename: 'Lab.pdf',
    now: 0,
  });
}

function run(job: DownloadJob, events: Array<[JobEvent, number]>) {
  let current = job;
  const effects = [];
  for (const [event, now] of events) {
    const step = nextJob(current, event, now);
    current = step.job;
    effects.push(...step.effects);
  }
  return { job: current, effects };
}

const started = (id = 11): Array<[JobEvent, number]> => [
  [{ type: 'admitted' }, 1],
  [{ type: 'started', downloadId: id }, 2],
];

describe('new engine: job lifecycle', () => {
  it('runs a clean download to done and reports once', () => {
    const { job, effects } = run(driveJob(), [
      ...started(),
      [{ type: 'completed', item: { downloadId: 11, state: 'complete', mime: 'application/pdf', filename: '/d/Lab.pdf', totalBytes: 10, bytesReceived: 10 } }, 3],
    ]);
    expect(job.phase).toBe('done');
    expect(job.savedAs).toBe('/d/Lab.pdf');
    expect(effects.filter((e) => e.type === 'settled')).toEqual([{ type: 'settled', outcome: 'done' }]);
    expect(job.triedAccounts).toEqual([0]);
  });

  it('drops an HTML page, sorts it, and moves to the next account', () => {
    const afterHtml = run(driveJob(), [
      ...started(),
      [{ type: 'completed', item: { downloadId: 11, state: 'complete', mime: 'text/html' } }, 3],
    ]);
    expect(afterHtml.effects).toContainEqual({ type: 'discard', downloadId: 11 });
    expect(afterHtml.effects).toContainEqual({ type: 'sort-page', url: lastUrl(afterHtml.job) });
    const sorted = nextJob(afterHtml.job, { type: 'page-sorted', verdict: { kind: 'sign-in', tryNextAccount: true } }, 4);
    expect(sorted.job.phase).toBe('queued');
    expect(sorted.job.account).toBe(1);
  });

  it('fails with the quota reason instead of sweeping accounts', () => {
    const { job } = run(driveJob(), [
      ...started(),
      [{ type: 'completed', item: { downloadId: 11, state: 'complete', mime: 'text/html' } }, 3],
      [{ type: 'page-sorted', verdict: { kind: 'quota', tryNextAccount: false } }, 4],
    ]);
    expect(job.phase).toBe('failed');
    expect(job.errorCode).toBe('DRIVE_QUOTA');
  });

  it('follows the virus-scan link once, then gives the honest reason', () => {
    const scanUrl = 'https://drive.usercontent.google.com/download?id=f1&confirm=t&uuid=u';
    const first = run(driveJob(), [
      ...started(),
      [{ type: 'completed', item: { downloadId: 11, state: 'complete', mime: 'text/html' } }, 3],
      [{ type: 'page-sorted', verdict: { kind: 'virus-scan', tryNextAccount: false, retryUrl: scanUrl } }, 4],
    ]);
    expect(first.job.phase).toBe('queued');
    expect(lastUrl(first.job)).toBe(`${scanUrl}&authuser=0`);
    const second = run(first.job, [
      ...started(12),
      [{ type: 'completed', item: { downloadId: 12, state: 'complete', mime: 'text/html' } }, 6],
      [{ type: 'page-sorted', verdict: { kind: 'virus-scan', tryNextAccount: false, retryUrl: scanUrl } }, 7],
    ]);
    expect(second.job.phase).toBe('failed');
    expect(second.job.errorCode).toBe('DRIVE_VIRUS_SCAN');
  });

  it('retries a network drop with the given delay, then stops after the last attempt', () => {
    let job = run(driveJob(), started()).job;
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      const step = nextJob(job, { type: 'interrupted', error: 'NETWORK_FAILED', canResume: false, retryDelayMs: 500 }, 10);
      expect(step.job.phase).toBe('waiting-retry');
      expect(step.job.retryAt).toBe(510);
      job = run(step.job, [
        [{ type: 'tick', retryDelayMs: 0 }, 600],
        [{ type: 'admitted' }, 601],
        [{ type: 'started', downloadId: 20 + attempt }, 602],
      ]).job;
    }
    const last = nextJob(job, { type: 'interrupted', error: 'NETWORK_FAILED', canResume: false, retryDelayMs: 500 }, 700);
    expect(last.job.phase).toBe('failed');
    expect(last.job.errorCode).toBe('NETWORK_FAILED');
  });

  it('resumes in place when the browser can', () => {
    const step = nextJob(run(driveJob(), started()).job, { type: 'interrupted', error: 'NETWORK_FAILED', canResume: true, retryDelayMs: 0 }, 5);
    expect(step.effects).toContainEqual({ type: 'resume', downloadId: 11 });
    expect(step.job.phase).toBe('running');
  });

  it('treats the user cancelling in the browser as a cancel, not an error', () => {
    const step = nextJob(run(driveJob(), started()).job, { type: 'interrupted', error: 'USER_CANCELED', canResume: false, retryDelayMs: 0 }, 5);
    expect(step.job.phase).toBe('cancelled');
  });

  it('fails a start that never answers, and retries a stalled transfer', () => {
    const admitted = nextJob(driveJob(), { type: 'admitted' }, 0).job;
    expect(nextJob(admitted, { type: 'tick', retryDelayMs: 0 }, START_TIMEOUT_MS).job.errorCode).toBe('DOWNLOAD_START_TIMEOUT');
    const running = run(driveJob(), started()).job;
    const stalled = nextJob(running, { type: 'tick', retryDelayMs: 100 }, 2 + STALL_TIMEOUT_MS);
    expect(stalled.job.phase).toBe('waiting-retry');
    expect(stalled.effects).toContainEqual({ type: 'discard', downloadId: 11 });
  });

  it('restarts once when the browser refuses a start', () => {
    const admitted = nextJob(driveJob(), { type: 'admitted' }, 0).job;
    const first = nextJob(admitted, { type: 'start-failed', reason: 'refused' }, 1);
    expect(first.job.phase).toBe('waiting-retry');
    const again = run(first.job, [
      [{ type: 'tick', retryDelayMs: 0 }, 2_000],
      [{ type: 'admitted' }, 2_001],
      [{ type: 'start-failed', reason: 'refused' }, 2_002],
    ]);
    expect(again.job.errorCode).toBe('BROWSER_START_FAIL');
  });

  it('lets a second button join and hears both', () => {
    const joined = nextJob(driveJob(), { type: 'join', asker: { requestId: 'r2', tabId: 8 } }, 1).job;
    const done = run(joined, [
      ...started(),
      [{ type: 'completed', item: { downloadId: 11, state: 'complete', mime: 'application/pdf' } }, 3],
    ]);
    expect(done.job.askers.map((a) => a.requestId)).toEqual(['r1', 'r2']);
    expect(done.job.phase).toBe('done');
  });

  it('retries a truncated file', () => {
    const step = nextJob(run(driveJob(), started()).job, {
      type: 'completed',
      item: { downloadId: 11, state: 'complete', mime: 'application/pdf', totalBytes: 100, bytesReceived: 40 },
    }, 3);
    expect(step.job.phase).toBe('waiting-retry');
    expect(step.effects).toContainEqual({ type: 'discard', downloadId: 11 });
  });

  it('ignores events after the end', () => {
    const cancelled = nextJob(driveJob(), { type: 'cancel' }, 1).job;
    expect(nextJob(cancelled, { type: 'admitted' }, 2)).toEqual({ job: cancelled, effects: [] });
  });
});
