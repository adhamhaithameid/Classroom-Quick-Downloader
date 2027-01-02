/** The local counts of the popup. Moved from the tests of the removed send code. */
import { describe, expect, it, vi } from 'vitest';
import type { AnalyticsEvent, LocalStats } from '../entrypoints/utils/analytics/types';

type FlushTestState = {
  cfg?: unknown;
  meta?: unknown;
  queue: AnalyticsEvent[];
  stats: LocalStats;
  validQueue: boolean;
};

function makeEvent(overrides: Partial<AnalyticsEvent> = {}): AnalyticsEvent {
  return {
    status: 'success',
    file_type: 'pdf',
    duration_ms: 200,
    bypass_used: false,
    language: 'en',
    ...overrides,
  };
}

async function loadFlushModule(state: FlushTestState, _unused = true) {
  vi.resetModules();
  vi.doMock('../entrypoints/utils/analytics/storage', () => ({
    loadStats: vi.fn(async () => ({ ...state.stats })),
    saveStats: vi.fn(async (stats: LocalStats) => {
      state.stats = { ...stats };
    }),
  }));
  return { mod: await import('../entrypoints/utils/analytics/flush') };
}

describe('local counts', () => {
  it('updateLocalStats leaves router decisions, entitlement checks and runtime errors out of the download counters', async () => {
    const state: FlushTestState = {
      cfg: {
        configVersion: 2,
        batchSize: 10,
        maxDailyRequests: 50,
        maxRetry: 2,
        flushMode: 'next_day',
        lowUsageFlushMinutes: 1440,
        midUsageFlushMinutes: 1440,
        highUsageFlushMinutes: 1440,
        remoteEnabled: true,
        cancelHoldDelayMs: 1000,
        dailyFlushWindowStartUtc: 1,
        dailyFlushWindowMinutes: 120,
        maxEventsPerRequest: 5000,
      },
      meta: {
        lastFlushAt: null,
        nextRetryAt: null,
        backoffIndex: 0,
      },
      queue: [],
      stats: {
        total: 0,
        byType: {},
        success: 0,
        fail: 0,
        cancelled: 0,
        attempts: 0,
        bySpeed: { fast: 0, medium: 0, slow: 0 },
        bypassCount: 0,
        failByErrorType: {},
        byLanguage: {},
        lastUpdated: Date.now(),
      },
      validQueue: true,
    };
    const { mod } = await loadFlushModule(state, true);
    const untouched = structuredClone(state.stats);
    await mod.updateLocalStats(makeEvent({ status: 'success', file_type: 'engine_router_decision' }));
    await mod.updateLocalStats(makeEvent({ status: 'success', file_type: 'entitlement_check' }));
    await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'entitlement_check', duration_ms: 20000, bypass_used: true }));
    await mod.updateLocalStats(makeEvent({ status: 'fail', file_type: 'runtime_error', error_type: 'boom', language: 'ar' }));
    // The early return skips ALL local stats, not only the download counters:
    // attempts (which feeds the uninstall URL), bySpeed, byLanguage, cancelled,
    // failByErrorType and bypassCount stay exactly as they were.
    expect(state.stats).toEqual(untouched);
    expect(state.stats.attempts).toBe(0);
    expect(state.stats.bySpeed).toEqual({ fast: 0, medium: 0, slow: 0 });

    await mod.updateLocalStats(makeEvent({ status: 'success', file_type: 'jpg' }));
    expect(state.stats.total).toBe(1);
    expect(state.stats.byType).toEqual({ jpg: 1 });
    expect(state.stats.success).toBe(1);
  });

  it('updateLocalStats tracks status counters and buckets', async () => {
    const state: FlushTestState = {
      cfg: {
        configVersion: 2,
        batchSize: 10,
        maxDailyRequests: 50,
        maxRetry: 2,
        flushMode: 'next_day',
        lowUsageFlushMinutes: 1440,
        midUsageFlushMinutes: 1440,
        highUsageFlushMinutes: 1440,
        remoteEnabled: true,
        cancelHoldDelayMs: 1000,
        dailyFlushWindowStartUtc: 1,
        dailyFlushWindowMinutes: 120,
        maxEventsPerRequest: 5000,
      },
      meta: {
        lastFlushAt: null,
        nextRetryAt: null,
        backoffIndex: 0,
      },
      queue: [],
      stats: {
        total: 0,
        byType: {},
        success: 0,
        fail: 0,
        cancelled: 0,
        attempts: 0,
        bySpeed: { fast: 0, medium: 0, slow: 0 },
        bypassCount: 0,
        failByErrorType: {},
        byLanguage: {},
        lastUpdated: Date.now(),
      },
      validQueue: true,
    };
    const { mod } = await loadFlushModule(state, true);
    await mod.updateLocalStats(makeEvent({ status: 'success', duration_ms: 1000, bypass_used: true }));
    await mod.updateLocalStats(makeEvent({ status: 'fail', error_type: 'NETWORK', duration_ms: 5000 }));
    await mod.updateLocalStats(makeEvent({ status: 'cancelled', duration_ms: 20000, language: 'ar' }));
    expect(state.stats.total).toBe(2);
    expect(state.stats.byType?.pdf).toBe(2);
    expect(state.stats.success).toBe(1);
    expect(state.stats.fail).toBe(1);
    expect(state.stats.cancelled).toBe(1);
    expect(state.stats.attempts).toBe(3);
    expect(state.stats.failByErrorType?.NETWORK).toBe(1);
    expect(state.stats.bySpeed?.fast).toBe(1);
    expect(state.stats.bySpeed?.medium).toBe(1);
    expect(state.stats.bySpeed?.slow).toBe(1);
  });

  it('updateLocalStats does not count cancelled-only file types in totals', async () => {
    const state: FlushTestState = {
      cfg: {
        configVersion: 2,
        batchSize: 10,
        maxDailyRequests: 50,
        maxRetry: 2,
        flushMode: 'next_day',
        lowUsageFlushMinutes: 1440,
        midUsageFlushMinutes: 1440,
        highUsageFlushMinutes: 1440,
        remoteEnabled: true,
        cancelHoldDelayMs: 1000,
        dailyFlushWindowStartUtc: 1,
        dailyFlushWindowMinutes: 120,
        maxEventsPerRequest: 5000,
      },
      meta: {
        lastFlushAt: null,
        nextRetryAt: null,
        backoffIndex: 0,
      },
      queue: [],
      stats: {
        total: 0,
        byType: {},
        success: 0,
        fail: 0,
        cancelled: 0,
        attempts: 0,
        bySpeed: { fast: 0, medium: 0, slow: 0 },
        bypassCount: 0,
        failByErrorType: {},
        byLanguage: {},
        lastUpdated: Date.now(),
      },
      validQueue: true,
    };
    const { mod } = await loadFlushModule(state, true);
    await mod.updateLocalStats(makeEvent({ status: 'success', file_type: 'pdf' }));
    await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'pptx' }));
    await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'docx' }));

    expect(state.stats.total).toBe(1);
    expect(state.stats.byType?.pdf).toBe(1);
    expect(state.stats.byType?.pptx).toBeUndefined();
    expect(state.stats.byType?.docx).toBeUndefined();
    expect(state.stats.cancelled).toBe(2);
    expect(state.stats.attempts).toBe(3);
  });

  it('updateLocalStats initializes nullable counters/maps when stats are partially populated', async () => {
    const state: FlushTestState = {
      cfg: {
        configVersion: 2,
        batchSize: 10,
        maxDailyRequests: 50,
        maxRetry: 2,
        flushMode: 'next_day',
        lowUsageFlushMinutes: 1440,
        midUsageFlushMinutes: 1440,
        highUsageFlushMinutes: 1440,
        remoteEnabled: true,
        cancelHoldDelayMs: 1000,
        dailyFlushWindowStartUtc: 1,
        dailyFlushWindowMinutes: 120,
        maxEventsPerRequest: 5000,
      },
      meta: {
        lastFlushAt: null,
        nextRetryAt: null,
        backoffIndex: 0,
      },
      queue: [],
      stats: {
        total: 0,
        byType: {},
      },
      validQueue: true,
    };
    const { mod } = await loadFlushModule(state, true);
    await mod.updateLocalStats(makeEvent({
      status: 'fail',
      error_type: 'TIMEOUT',
      bypass_used: true,
      language: 'fr',
    }));
    await mod.updateLocalStats(makeEvent({
      status: 'fail',
      error_type: undefined,
      bypass_used: true,
      language: 'fr',
    }));
    await mod.updateLocalStats(makeEvent({
      status: 'cancelled',
      bypass_used: true,
      language: 'fr',
    }));
    await mod.updateLocalStats(makeEvent({
      status: 'success',
      bypass_used: true,
      language: 'fr',
    }));
    await mod.updateLocalStats(makeEvent({
      status: 'mystery' as unknown as AnalyticsEvent['status'],
      bypass_used: true,
      language: 'fr',
    }));

    expect(state.stats.total).toBe(3);
    expect(state.stats.byType?.pdf).toBe(3);
    expect(state.stats.fail).toBe(2);
    expect(state.stats.cancelled).toBe(1);
    expect(state.stats.success).toBe(1);
    expect(state.stats.bypassCount).toBe(5);
    expect(state.stats.byLanguage?.fr).toBe(5);
    expect(state.stats.failByErrorType?.TIMEOUT).toBe(1);
  });

  describe('issue #156 cancelled accounting contract', () => {
    const baseState = (): FlushTestState => ({
      cfg: {
        configVersion: 2,
        batchSize: 10,
        maxDailyRequests: 50,
        maxRetry: 2,
        flushMode: 'next_day',
        lowUsageFlushMinutes: 1440,
        midUsageFlushMinutes: 1440,
        highUsageFlushMinutes: 1440,
        remoteEnabled: true,
        cancelHoldDelayMs: 1000,
        dailyFlushWindowStartUtc: 1,
        dailyFlushWindowMinutes: 120,
        maxEventsPerRequest: 5000,
      },
      meta: {
        lastFlushAt: null,
        nextRetryAt: null,
        backoffIndex: 0,
      },
      queue: [],
      stats: {
        total: 0,
        byType: {},
        success: 0,
        fail: 0,
        cancelled: 0,
        attempts: 0,
        bySpeed: { fast: 0, medium: 0, slow: 0 },
        bypassCount: 0,
        failByErrorType: {},
        byLanguage: {},
        lastUpdated: Date.now(),
      },
      validQueue: true,
    });

    const resetStats = (state: FlushTestState): void => {
      state.stats = {
        total: 0,
        byType: {},
        success: 0,
        fail: 0,
        cancelled: 0,
        attempts: 0,
        bySpeed: { fast: 0, medium: 0, slow: 0 },
        bypassCount: 0,
        failByErrorType: {},
        byLanguage: {},
        lastUpdated: Date.now(),
      };
    };

    it('keeps total equal to success + fail across all 3-event status permutations', async () => {
      const statuses: Array<AnalyticsEvent['status']> = ['success', 'fail', 'cancelled'];
      const fileTypes: Array<AnalyticsEvent['file_type']> = ['pdf', 'docx', 'pptx'];
      const state = baseState();
      const { mod } = await loadFlushModule(state, true);

      for (const first of statuses) {
        for (const second of statuses) {
          for (const third of statuses) {
            const sequence = [first, second, third];
            resetStats(state);

            for (let i = 0; i < sequence.length; i += 1) {
              await mod.updateLocalStats(makeEvent({
                status: sequence[i],
                file_type: fileTypes[i],
                duration_ms: i === 0 ? 1000 : i === 1 ? 3000 : 15000,
                language: i === 2 ? 'ar' : 'en',
                bypass_used: i !== 1,
              }));
            }

            const successCount = sequence.filter((status) => status === 'success').length;
            const failCount = sequence.filter((status) => status === 'fail').length;
            const cancelledCount = sequence.filter((status) => status === 'cancelled').length;
            const expectedCountedTotal = successCount + failCount;

            expect(state.stats.total).toBe(expectedCountedTotal);
            expect(state.stats.success).toBe(successCount);
            expect(state.stats.fail).toBe(failCount);
            expect(state.stats.cancelled).toBe(cancelledCount);
            expect(state.stats.total).toBe((state.stats.success ?? 0) + (state.stats.fail ?? 0));

            const byTypeTotal = Object.values(state.stats.byType ?? {}).reduce((sum, value) => sum + value, 0);
            expect(byTypeTotal).toBe(expectedCountedTotal);
          }
        }
      }
    });

    it('does not create new byType entries from cancelled-only events and does not bump existing byType counts', async () => {
      const state = baseState();
      const { mod } = await loadFlushModule(state, true);

      await mod.updateLocalStats(makeEvent({ status: 'success', file_type: 'pdf' }));
      await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'pdf' }));
      await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'xlsx' }));
      await mod.updateLocalStats(makeEvent({ status: 'cancelled', file_type: 'xlsx' }));

      expect(state.stats.total).toBe(1);
      expect(state.stats.success).toBe(1);
      expect(state.stats.fail).toBe(0);
      expect(state.stats.cancelled).toBe(3);
      expect(state.stats.byType?.pdf).toBe(1);
      expect(state.stats.byType?.xlsx).toBeUndefined();
    });

    it('still tracks attempts, speed, bypass, and language for cancelled events while leaving failByErrorType untouched', async () => {
      const state = baseState();
      const { mod } = await loadFlushModule(state, true);

      await mod.updateLocalStats(makeEvent({
        status: 'cancelled',
        file_type: 'docx',
        duration_ms: 1500,
        bypass_used: true,
        language: 'en',
        error_type: 'NETWORK',
      }));
      await mod.updateLocalStats(makeEvent({
        status: 'cancelled',
        file_type: 'docx',
        duration_ms: 3000,
        bypass_used: false,
        language: 'en',
        error_type: 'TIMEOUT',
      }));
      await mod.updateLocalStats(makeEvent({
        status: 'cancelled',
        file_type: 'docx',
        duration_ms: 15000,
        bypass_used: true,
        language: 'ar',
      }));

      expect(state.stats.total).toBe(0);
      expect(state.stats.success).toBe(0);
      expect(state.stats.fail).toBe(0);
      expect(state.stats.cancelled).toBe(3);
      expect(state.stats.attempts).toBe(3);
      expect(state.stats.byType?.docx).toBeUndefined();
      expect(state.stats.bySpeed?.fast).toBe(1);
      expect(state.stats.bySpeed?.medium).toBe(1);
      expect(state.stats.bySpeed?.slow).toBe(1);
      expect(state.stats.bypassCount).toBe(2);
      expect(state.stats.byLanguage?.en).toBe(2);
      expect(state.stats.byLanguage?.ar).toBe(1);
      expect(state.stats.failByErrorType).toEqual({});
    });
  });
});

describe('stored counts', () => {
  const load = async () => {
    vi.resetModules();
    vi.doUnmock('../entrypoints/utils/analytics/storage');
    return import('../entrypoints/utils/analytics/storage');
  };

  it('normalizeStats fills missing fields safely', async () => {
    const { normalizeStats } = await load();
    const stats = normalizeStats({
      total: 3,
      byType: { pdf: 2 },
      bySpeed: { fast: 1 },
      byLanguage: { en: 1 },
    });
    expect(stats.total).toBe(3);
    expect(stats.byType.pdf).toBe(2);
    expect(stats.bySpeed?.fast).toBe(1);
    expect(stats.bySpeed?.medium).toBe(0);
    expect(stats.bySpeed?.slow).toBe(0);
    expect(stats.byLanguage?.en).toBe(1);
  });
  it('normalizeStats maps all persisted stat buckets when provided', async () => {
    const { normalizeStats } = await load();
    const stats = normalizeStats({
      total: 10,
      byType: { pdf: 5, doc: 5 },
      success: 8,
      fail: 1,
      cancelled: 1,
      attempts: 10,
      bySpeed: { fast: 3, medium: 4, slow: 3 },
      bypassCount: 2,
      failByErrorType: { NETWORK: 1 },
      byLanguage: { en: 9, ar: 1 },
      lastUpdated: 123456,
    });
    expect(stats.total).toBe(10);
    expect(stats.success).toBe(8);
    expect(stats.fail).toBe(1);
    expect(stats.cancelled).toBe(1);
    expect(stats.attempts).toBe(10);
    expect(stats.bySpeed).toEqual({ fast: 3, medium: 4, slow: 3 });
    expect(stats.bypassCount).toBe(2);
    expect(stats.failByErrorType).toEqual({ NETWORK: 1 });
    expect(stats.byLanguage).toEqual({ en: 9, ar: 1 });
    expect(stats.lastUpdated).toBe(123456);
  });
  it('normalizeStats returns safe defaults for nullish input', async () => {
    const { normalizeStats } = await load();
    const stats = normalizeStats(undefined);
    expect(stats.total).toBe(0);
    expect(stats.lastUpdated).toBeTypeOf('number');
  });

  it('loadStats and saveStats keep the counts, and a broken storage reads as zero', async () => {
    const { loadStats, saveStats, normalizeStats } = await load();
    const kept: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: {},
      storage: { local: {
        get: (keys: string[], done: (values: object) => void) => done(Object.fromEntries(keys.map((key) => [key, kept[key]]))),
        set: (values: object, done: () => void) => (Object.assign(kept, values), done()),
      } },
    });
    await saveStats({ ...normalizeStats({}), total: 8, success: 7 });
    expect(await loadStats()).toMatchObject({ total: 8, success: 7 });
    vi.stubGlobal('chrome', { storage: { local: { get: () => { throw new Error('no'); } } } });
    expect((await loadStats()).total).toBe(0);
    vi.unstubAllGlobals();
  });
});
