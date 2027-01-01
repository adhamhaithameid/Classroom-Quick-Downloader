import { describe, expect, it } from 'vitest';
import type { DownloadJob, JobPhase } from '../../src/contracts/download';
import { DEFAULT_START_GAP_MS, planSchedule } from '../../src/core/acquire/schedule';

function job(id: string, phase: JobPhase, extra: Partial<DownloadJob> = {}): DownloadJob {
  return {
    id,
    fileKey: id,
    ask: { requestId: id, url: 'https://drive.google.com/file/d/x/view' },
    askers: [{ requestId: id }],
    target: { source: 'drive', baseUrl: 'https://drive.usercontent.google.com/download?id=x', startAccount: null },
    filename: `${id}.pdf`,
    phase,
    account: null,
    triedAccounts: [],
    retries: 0,
    createdAt: Number(id.replace(/\D/g, '')) || 0,
    updatedAt: 0,
    ...extra,
  };
}

describe('new engine: schedule', () => {
  it('admits the oldest queued job when a slot is free', () => {
    const plan = planSchedule({ jobs: [job('j2', 'queued'), job('j1', 'queued')], now: 10_000, lastStartAt: 0 });
    expect(plan.admit).toEqual(['j1']);
    expect(plan.wakeAt).toBe(10_000 + DEFAULT_START_GAP_MS);
  });

  it('never runs more than three at once', () => {
    const jobs = [job('j1', 'running'), job('j2', 'running'), job('j3', 'starting'), job('j4', 'queued')];
    expect(planSchedule({ jobs, now: 10_000, lastStartAt: 0 }).admit).toEqual([]);
  });

  it('spaces starts', () => {
    const plan = planSchedule({ jobs: [job('j1', 'queued')], now: 1_000, lastStartAt: 900 });
    expect(plan.admit).toEqual([]);
    expect(plan.wakeAt).toBe(900 + DEFAULT_START_GAP_MS);
  });

  it('wakes for the earliest retry or deadline', () => {
    const plan = planSchedule({
      jobs: [job('j1', 'waiting-retry', { retryAt: 5_000 }), job('j2', 'running', { deadlineAt: 4_000 })],
      now: 1_000,
      lastStartAt: 0,
    });
    expect(plan.wakeAt).toBe(4_000);
  });
});
