import { describe, expect, it } from 'vitest';
import type { DownloadJob } from '../../src/contracts/download';
import {
  savedExt,
  settlePlan,
  statusDelivery,
  tabStatus,
} from '../../entrypoints/background/download-engine/status';

function job(extra: Partial<DownloadJob> = {}): DownloadJob {
  return {
    id: 'j1',
    fileKey: 'f1',
    ask: { requestId: 'r1', url: 'https://drive.google.com/file/d/f1/view', name: 'Essay', pageType: 'stream' },
    askers: [],
    target: { source: 'drive', baseUrl: 'https://drive.google.com/uc?id=f1', expectedExt: 'pdf' },
    filename: 'English/Essay.pdf',
    phase: 'running',
    account: 0,
    triedAccounts: [0],
    retries: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    totalBytes: 50,
    ...extra,
  } as DownloadJob;
}

describe('new engine: status words', () => {
  it('maps every engine status to the classic words', () => {
    const j = job({ errorCode: 'DRIVE_QUOTA' });
    expect(tabStatus(j, { kind: 'queued' })).toMatchObject({ status: 'trying', errorCode: 'QUEUED' });
    expect(tabStatus(j, { kind: 'trying', note: 'account' })).toMatchObject({ errorCode: 'ACCOUNT_RETRY' });
    expect(tabStatus(j, { kind: 'trying', note: 'retry' })).toMatchObject({ errorCode: 'TRANSIENT_RETRY' });
    expect(tabStatus(j, { kind: 'progress', received: 1, total: 2 })).toEqual({
      status: 'progress',
      progress: { received: 1, total: 2 },
    });
    expect(tabStatus(j, { kind: 'done' })).toEqual({ status: 'success' });
    expect(tabStatus(j, { kind: 'cancelled' })).toEqual({ status: 'cancelled' });
    const failed = tabStatus(j, { kind: 'failed', failure: 'quota' });
    expect(failed.status).toBe('error');
    expect(failed.errorCode).toBe('DRIVE_QUOTA');
    expect((failed.userMessage ?? '').length).toBeGreaterThan(0);
  });

  it('falls back to a plain failure line for an unknown code', () => {
    expect(tabStatus(job({ errorCode: 'NOPE_NOT_A_CODE' }), { kind: 'failed', failure: 'quota' }).userMessage).toBe(
      'The download failed. Try again.',
    );
  });
});

describe('new engine: who hears a status', () => {
  it('sends tab askers every status, with progress when there is some', () => {
    const delivery = statusDelivery(job(), { requestId: 'r1', tabId: 7, via: 'message' }, {
      kind: 'progress',
      received: 5,
      total: 10,
    });
    expect(delivery).toEqual({
      via: 'tab',
      tabId: 7,
      message: {
        type: 'CQD_DOWNLOAD_STATUS',
        requestId: 'r1',
        status: 'progress',
        progress: { received: 5, total: 10 },
      },
    });
  });

  it('tells the bridge only the end of a job', () => {
    const asker = { requestId: 'b1', via: 'bridge' as const };
    expect(statusDelivery(job(), asker, { kind: 'trying', note: 'retry' })).toBeNull();
    expect(statusDelivery(job(), asker, { kind: 'progress', received: 1, total: 2 })).toBeNull();
    expect(statusDelivery(job(), asker, { kind: 'done' })).toEqual({
      via: 'bridge',
      requestId: 'b1',
      status: { status: 'success' },
    });
  });

  it('skips a tab asker with no tab', () => {
    expect(statusDelivery(job(), { requestId: 'r1' }, { kind: 'done' })).toBeNull();
  });
});

describe('new engine: settle bookkeeping', () => {
  it('records a finished download everywhere the classic settle does', () => {
    const plan = settlePlan(job({ savedAs: '/home/u/Downloads/Essay.PDF' }), 'done', 4_000);
    expect(plan.event).toMatchObject({
      strategy: 'new-drive',
      type: 'pdf',
      status: 'success',
      duration_ms: 3_000,
      retries: 1,
      pageType: 'stream',
    });
    expect(plan.event.error_type).toBeUndefined();
    expect(plan.history).toEqual({
      row: {
        requestId: 'r1',
        baseUrl: 'https://drive.google.com/uc?id=f1',
        originalUrl: 'https://drive.google.com/file/d/f1/view',
        fileMeta: { name: 'Essay.pdf', ext: 'pdf' },
        totalBytes: 50,
        ask: { name: 'Essay' },
      },
      status: 'success',
      errorCode: undefined,
    });
    expect(plan.notify).toBe('success');
    expect(plan.count).toBe(true);
  });

  it('gives History what the page said about the file', () => {
    const asked = job();
    const ask = { ...asked.ask, name: 'Essay', course: 'English', topic: 'Week 1', post: 'Read this', kind: 'docs' };
    expect(settlePlan({ ...asked, ask }, 'done', 4_000).history?.row.ask).toEqual({
      name: 'Essay', course: 'English', topic: 'Week 1', post: 'Read this', kind: 'docs',
    });
  });

  it('records a failure with its code and does not count it', () => {
    const plan = settlePlan(job({ errorCode: 'DRIVE_QUOTA' }), 'failed', 2_000);
    expect(plan.event).toMatchObject({ status: 'fail', error_type: 'DRIVE_QUOTA' });
    expect(plan.history?.status).toBe('failed');
    expect(plan.notify).toBe('fail');
    expect(plan.count).toBe(false);
  });

  it('records only the analytics event for a cancel', () => {
    const plan = settlePlan(job(), 'cancelled', 2_000);
    expect(plan.event.status).toBe('cancelled');
    expect(plan.history).toBeUndefined();
    expect(plan.notify).toBeUndefined();
    expect(plan.count).toBe(false);
  });

  it('takes the file type from the saved name, then the expected one', () => {
    expect(savedExt(job({ savedAs: 'a/b/report.DOCX' }))).toBe('docx');
    expect(savedExt(job())).toBe('pdf');
    expect(savedExt(job({ target: { source: 'direct', baseUrl: 'https://x.test/a' } as DownloadJob['target'] }))).toBe(
      'unknown',
    );
  });
});
