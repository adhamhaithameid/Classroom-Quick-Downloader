import { describe, expect, it, vi } from 'vitest';
import {
  COUNT_REPORT_INTERVAL_MS,
  reportLifetimeCountIfDue,
} from '../entrypoints/utils/analytics/count-reporter';

// Per-install lifetime totals (owner decision 2026-12-21): milestone and
// every-100th reports alone left most installs silent for weeks, so each
// install also reports its lifetime count at most once a week.
function makeStorage(initial: Record<string, unknown> = {}) {
  const store = { ...initial };
  return {
    store,
    get: vi.fn(async (key: string) => (key in store ? { [key]: store[key] } : {})),
    set: vi.fn(async (patch: Record<string, unknown>) => {
      Object.assign(store, patch);
    }),
  };
}

const stats = async () => ({ installId: 'install-1', lifetimeCount: 57 });
const DAY = 24 * 60 * 60 * 1000;

describe('weekly lifetime-count report', () => {
  it('reports once when no report was sent before, then waits a week', async () => {
    const storage = makeStorage();
    const report = vi.fn(async () => ({ success: true }));
    let t = 1_000 * DAY;
    const deps = { now: () => t, loadStats: stats, storage, report };
    expect(await reportLifetimeCountIfDue(deps)).toBe(true);
    expect(report).toHaveBeenCalledWith({ installId: 'install-1', lifetimeCount: 57 });
    t += DAY;
    expect(await reportLifetimeCountIfDue(deps)).toBe(false);
    t += COUNT_REPORT_INTERVAL_MS;
    expect(await reportLifetimeCountIfDue(deps)).toBe(true);
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('does not stamp a failed or skipped report, so it retries on the next start', async () => {
    const storage = makeStorage();
    const report = vi.fn(async () => ({ success: false, skipped: true }));
    const deps = { now: () => 1_000 * DAY, loadStats: stats, storage, report };
    expect(await reportLifetimeCountIfDue(deps)).toBe(false);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('skips installs that have not downloaded anything yet', async () => {
    const report = vi.fn(async () => ({ success: true }));
    const deps = {
      now: () => 1_000 * DAY,
      loadStats: async () => ({ installId: 'install-2', lifetimeCount: 0 }),
      storage: makeStorage(),
      report,
    };
    expect(await reportLifetimeCountIfDue(deps)).toBe(false);
    expect(report).not.toHaveBeenCalled();
  });
});
