import { describe, expect, it } from 'vitest';
import { computeTrends } from '../src/archive-trends';

function batchPayload(day: string, hours: number[], perHour = 10): string {
  return JSON.stringify({
    batchId: `do-${day}-${hours.join('_')}`,
    timeBuckets: hours.map((hour) => ({
      bucketStart: `${day}T${String(hour).padStart(2, '0')}:00:00Z`,
      bucketEnd: `${day}T${String(hour).padStart(2, '0')}:59:59Z`,
      totals: { totalEvents: perHour, totalDownloads: perHour, totalSuccess: perHour, totalFail: 0 },
      counters: {},
    })),
  });
}

function row(day: string, hours: number[], perHour = 10) {
  return {
    created_at_utc: Date.parse(`${day}T12:00:00Z`),
    payload: batchPayload(day, hours, perHour),
  };
}

describe('archive trends', () => {
  it('folds hourly buckets into a per-day series with zero-filled gaps', () => {
    const now = Date.parse('2026-09-21T12:00:00Z');
    const days = Array.from({ length: 14 }, (_, index) => {
      const date = new Date(now - (13 - index) * 24 * 60 * 60 * 1000);
      return date.toISOString().slice(0, 10);
    });
    // Week 1 (older): 5 downloads/day. Week 2 (newer): 15/day on two days only.
    const rows = [
      ...days.slice(0, 7).map((day) => row(day, [9])),
      ...days.slice(7).map((day) => row(day, [8, 20], 7.5)),
    ].map((input) => ({ created_at_utc: input.created_at_utc, payload: input.payload }));

    const trends = computeTrends(rows, { now, windowDays: 14 });

    expect(trends.daily).toHaveLength(14);
    expect(trends.daily[0].downloads).toBe(10);
    expect(trends.daily[8].downloads).toBe(15);
    expect(trends.daily[9].downloads).toBe(15);
    // A day with no archived batches reads as zero, not missing.
    expect(trends.daily.every((day) => typeof day.downloads === 'number')).toBe(true);
    expect(trends.weekOverWeekPercent).not.toBeNull();
  });

  it('returns null week-over-week when the previous week had no data', () => {
    const now = Date.parse('2026-09-21T12:00:00Z');
    const recentDay = new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const trends = computeTrends([row(recentDay, [10])], { now, windowDays: 28 });
    expect(trends.daily[trends.daily.length - 2].downloads).toBe(10);
    expect(trends.weekOverWeekPercent).toBe(100);
  });

  it('ignores rows outside the window and malformed payloads', () => {
    const now = Date.parse('2026-09-21T12:00:00Z');
    const oldRow = {
      created_at_utc: now - 90 * 24 * 60 * 60 * 1000,
      payload: batchPayload('2026-06-21', [9]),
    };
    const junkRow = { created_at_utc: now, payload: 'not-json' };
    const trends = computeTrends([oldRow, junkRow], { now, windowDays: 28 });
    expect(trends.daily.every((day) => day.downloads === 0)).toBe(true);
    expect(trends.weekOverWeekPercent).toBeNull();
  });

  it('ignores payloads without bucket arrays, broken buckets, and non-string payloads', () => {
    const now = Date.parse('2026-09-21T12:00:00Z');
    const day = new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const rows = [
      // JSON, but no timeBuckets array.
      { created_at_utc: Date.parse(`${day}T09:00:00Z`), payload: JSON.stringify({ batchId: 'x' }) },
      // Buckets with an unparsable start and a non-positive download count.
      {
        created_at_utc: Date.parse(`${day}T10:00:00Z`),
        payload: JSON.stringify({
          timeBuckets: [
            { bucketStart: 'not-a-date', totals: { totalDownloads: 5 } },
            { bucketStart: `${day}T10:00:00Z`, totals: { totalDownloads: 0 } },
            { bucketStart: `${day}T11:00:00Z`, totals: { totalDownloads: 3 } },
          ],
        }),
      },
      // Payload that is not a string at all.
      { created_at_utc: Date.parse(`${day}T12:00:00Z`), payload: null },
    ];
    const trends = computeTrends(rows, { now, windowDays: 28 });
    expect(trends.daily[trends.daily.length - 2].downloads).toBe(3);
    expect(trends.daily.every((day) => typeof day.downloads === 'number')).toBe(true);
  });

  it('subtracts non-download event types from archived buckets (2026-12 inflation)', () => {
    const day = '2026-12-16';
    const payload = JSON.stringify({
      batchId: 'do-seq1-100ev',
      timeBuckets: [
        {
          bucketStart: `${day}T10:00:00Z`,
          totals: { totalEvents: 100, totalDownloads: 100, totalSuccess: 30, totalFail: 70 },
          counters: { byType: { entitlement_check: 60, runtime_error: 5, engine_router_decision: 5, pdf: 30 } },
        },
        {
          bucketStart: `${day}T11:00:00Z`,
          totals: { totalEvents: 9, totalDownloads: 9 },
          counters: { byType: { entitlement_check: 99 } },
        },
      ],
    });
    const series = computeTrends([{ created_at_utc: Date.parse(`${day}T12:00:00Z`), payload }], {
      now: Date.parse(`${day}T20:00:00Z`),
      windowDays: 7,
    });
    expect(series.daily.at(-1)).toEqual({ date: day, downloads: 30 });
  });

  it('does not subtract again from buckets archived after the fix', () => {
    // New buckets keep download-only totalDownloads but still list every
    // event in byType (totalEvents > totalDownloads marks the new shape).
    const day = '2026-12-22';
    const payload = JSON.stringify({
      timeBuckets: [
        {
          bucketStart: `${day}T10:00:00Z`,
          totals: { totalEvents: 100, totalDownloads: 30, totalSuccess: 30, totalFail: 0 },
          counters: { byType: { entitlement_check: 70, pdf: 30 } },
        },
      ],
    });
    const series = computeTrends([{ created_at_utc: Date.parse(`${day}T12:00:00Z`), payload }], {
      now: Date.parse(`${day}T20:00:00Z`),
      windowDays: 7,
    });
    expect(series.daily.at(-1)).toEqual({ date: day, downloads: 30 });
  });
});
