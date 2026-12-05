import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env as DownloadsEnv } from "../src/downloads_do";
import type { DurableObjectState } from "@cloudflare/workers-types";
import type { StoredEvent } from "../src/types";

// ldlz + 0wmv: the daily alarm must survive a delayed fire (catch-up window),
// the exception path of the flush must dead-letter an exhausted head batch,
// and the pipeline-health stale thresholds must follow the daily cadence
// (26h warn / 48h critical) with old-default instances migrated.

const STORAGE_KEY = "analytics_state";

vi.mock("../src/event-archive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/event-archive")>();
  return {
    ...actual,
    ensureArchiveSchema: vi.fn(async () => ({ ok: true })),
    archiveBatch: vi.fn(async (..._args: unknown[]) => {
      return { ok: true };
    }),
    pruneArchive: vi.fn(async () => true),
    readArchiveStats: vi.fn(async () => null),
  };
});

import { archiveBatch } from "../src/event-archive";
const archiveBatchMock = vi.mocked(archiveBatch);

class MockStorage {
  private map = new Map<string, unknown>();
  private alarm: number | null = null;

  seed(key: string, value: unknown): void {
    this.map.set(key, value);
  }

  dump(): Record<string, unknown> {
    // persist() shards the large collections into their own storage values
    // (see downloads_do SHARDED STATE STORAGE) — merge them back for tests.
    const core = (this.map.get(STORAGE_KEY) ?? {}) as Record<string, unknown>;
    return {
      ...core,
      pendingBatches: this.map.get("analytics_pending_batches") ?? core.pendingBatches,
      buffer: this.map.get("analytics_buffer") ?? core.buffer,
    };
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }

  async setAlarm(ts: number): Promise<void> {
    this.alarm = ts;
  }

  async deleteAlarm(): Promise<void> {
    this.alarm = null;
  }
}

class MockState {
  storage = new MockStorage();
  waitUntil = vi.fn((p: Promise<unknown>) => p);
  blockConcurrencyWhile = vi.fn(async (fn: () => Promise<void>) => fn);
}

function makeEvent(seq: number): StoredEvent {
  return {
    status: "success",
    file_type: "pdf",
    browser: "chrome",
    os: "windows",
    ext_version: "1.9.2",
    duration_ms: 100,
    bypass_used: false,
    language: "en",
    timestamp: Date.now(),
    seq,
  };
}

function makePendingBatch(batchId: string, attempts: number, weightedCount: number) {
  return {
    batch: {
      batchId,
      generatedAt: Date.now(),
      timeZone: "UTC",
      summary: {
        totals: { totalEvents: 0, totalDownloads: 0, totalSuccess: 0, totalFail: 0 },
        browsers: {},
        os: {},
        countries: {},
        languages: {},
        versions: {},
        types: {},
        errorReasons: {},
        topBrowser: "unknown",
        topOs: "unknown",
        topCountry: "unknown",
        topType: "unknown",
      },
      timeBuckets: [],
    },
    weightedCount,
    maxSeq: weightedCount,
    attempts,
    createdAt: Date.now() - 60 * 60 * 1000,
  };
}

function makeDO(stored?: Record<string, unknown>) {
  const state = new MockState();
  if (stored) {
    state.storage.seed(STORAGE_KEY, stored);
  }
  const env = {
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
    SITE_CACHE_DB: { fake: "d1" },
  } as unknown as DownloadsEnv;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

async function callDOGetWithAdmin(
  obj: DownloadsDurable,
  path: string,
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await obj.fetch(
    new Request(`http://do${path}`, { method: "GET", headers: { "X-Admin-Secret": "secret" } }),
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body };
}

beforeEach(() => {
  vi.useFakeTimers();
  archiveBatchMock.mockClear().mockImplementation(async () => ({ ok: true }));
  return () => {
    vi.useRealTimers();
  };
});

describe("y2qn: concurrent archive flushes serialize", () => {
  it("archives buffered events exactly once when a second flush enters during the D1 await", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    // Hold the FIRST archiveBatch in-flight so the second flush overlaps it —
    // the DO input gate stays open across the D1 subrequest await.
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => (releaseFirst = resolve));
    archiveBatchMock.mockImplementationOnce(async () => {
      await gate;
      return { ok: true };
    });

    const { obj, state } = makeDO({
      buffer: [makeEvent(1), makeEvent(2), makeEvent(3), makeEvent(4)],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    const flush = (obj as unknown as {
      loaded: Promise<void>;
      flushBufferToArchive: (force: boolean) => Promise<unknown>;
    });
    await flush.loaded;
    const first = flush.flushBufferToArchive.call(obj, true);
    const second = flush.flushBufferToArchive.call(obj, true); // enters while the first awaits archiveBatch
    releaseFirst();
    const results = (await Promise.all([first, second])) as Array<{
      ok: boolean;
      sent: number;
      error?: string;
    }>;

    // The events were archived exactly once — not double-archived under two
    // batch ids, and the trim did not silently drop the tail.
    expect(archiveBatchMock).toHaveBeenCalledTimes(1);
    expect(state.storage.dump().buffer).toEqual([]);
    expect(state.storage.dump().committedSeq).toBe(4);
    // Exactly one flush moved events; the second drained honestly (sent 0).
    const moved = results.filter((r) => r.ok && r.sent > 0);
    expect(moved).toHaveLength(1);
    expect(moved[0]?.sent).toBe(4);
  });
});

describe("ldlz: daily alarm catch-up window", () => {
  it("flushes later in the day when the hour-0 alarm was missed", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    const { obj, state } = makeDO({
      buffer: [makeEvent(1), makeEvent(2)],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    expect(archiveBatchMock).toHaveBeenCalledTimes(1);
    expect(state.storage.dump().lastFlushAt).toBe(Date.now());
  });

  it("flushes a never-flushed DO's buffer on any alarm, not just hour 0 (bead dtj9)", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    // Fresh or restored DO: lastFlushAt never set, buffer holds events, and
    // the alarm fires mid-day. The old condition (lastFlushDay != null)
    // skipped the flush and waited up to 24h for the next 00:15 re-arm.
    const { obj, state } = makeDO({
      buffer: [makeEvent(1), makeEvent(2)],
      pendingBatches: [],
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    expect(archiveBatchMock).toHaveBeenCalledTimes(1);
    expect(state.storage.dump().lastFlushAt).toBe(Date.now());
  });

  it("archives cancelled downloads as cancelled, not failures (bead ipvj)", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    const { obj } = makeDO({
      buffer: [{ ...makeEvent(1), status: "cancelled" as const }],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    const payload = JSON.parse(archiveBatchMock.mock.calls[0]![1].payload as string) as {
      summary: { totals: Record<string, number> };
    };
    // The live DO counter separates cancelled from failed (4489); the
    // durable archive record must keep that distinction.
    expect(payload.summary.totals.totalCancelled).toBe(1);
    expect(payload.summary.totals.totalFail).toBe(0);
  });

  it("does not re-flush on the same day after a successful flush", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    const { obj } = makeDO({
      buffer: [makeEvent(1)],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-24T00:20:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    expect(archiveBatchMock).not.toHaveBeenCalled();
  });

  it("still flushes during hour 0 regardless of the last flush day", async () => {
    vi.setSystemTime(new Date("2026-10-24T00:30:00.000Z"));
    const { obj } = makeDO({
      buffer: [makeEvent(1)],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-24T00:20:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    expect(archiveBatchMock).toHaveBeenCalledTimes(1);
  });
});

describe("bead tp6o: compaction survives a crash between shard puts", () => {
  it("reconciles the batch with the untrimmed buffer via seq trim at commit", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    // persist() writes the batches shard BEFORE the buffer shard, so a crash
    // between the two puts reloads the NEW batch plus the OLD untrimmed
    // buffer. The events are durable in the batch; the commit-time seq trim
    // must retire the buffered copies without archiving them twice. (The
    // pre-fix order — buffer first — reloaded a trimmed buffer with no
    // batch, losing the compacted head permanently.)
    const events = Array.from({ length: 5000 }, (_, i) => makeEvent(i + 1));
    const batch = makePendingBatch("do-compact-1", 0, 5000);
    const { obj } = makeDO({
      buffer: events,
      pendingBatches: [batch],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 6000,
    });

    await obj.alarm();
    expect(archiveBatchMock).toHaveBeenCalledTimes(1);

    // A second alarm (next day) must not re-archive the buffered copies the
    // commit already retired — and must not lose them either.
    vi.setSystemTime(new Date("2026-10-25T05:00:00.000Z"));
    await obj.alarm();
    expect(archiveBatchMock).toHaveBeenCalledTimes(1);
  });
});

describe("0wmv: exception path dead-letters the exhausted head batch", () => {
  it("moves the head batch to the dead-letter queue when the archive write throws", async () => {
    vi.setSystemTime(new Date("2026-10-24T00:30:00.000Z"));
    archiveBatchMock.mockRejectedValue(new Error("d1 exploded"));
    const { obj, state } = makeDO({
      buffer: [],
      pendingBatches: [makePendingBatch("poison-1", 8, 3)],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 7 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    const after = state.storage.dump() as {
      pendingBatches?: unknown[];
      oracleDeadLetters?: Array<{ batchId: string; lastError?: string }>;
      deadLetteredBatchesTotal?: number;
    };
    expect(after.pendingBatches ?? []).toHaveLength(0);
    expect(after.oracleDeadLetters?.[0]?.batchId).toBe("poison-1");
    expect(after.deadLetteredBatchesTotal).toBe(1);
    expect(after.oracleDeadLetters?.[0]?.lastError).toContain("d1 exploded");
  });

  it("keeps the head batch queued while attempts remain", async () => {
    vi.setSystemTime(new Date("2026-10-24T00:30:00.000Z"));
    archiveBatchMock.mockRejectedValue(new Error("d1 exploded"));
    const { obj, state } = makeDO({
      buffer: [],
      pendingBatches: [makePendingBatch("young-1", 2, 3)],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 1 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    const after = state.storage.dump() as {
      pendingBatches?: Array<{ batch: { batchId: string }; attempts?: number }>;
      oracleDeadLetters?: unknown[];
    };
    expect(after.pendingBatches?.[0]?.batch.batchId).toBe("young-1");
    expect(after.pendingBatches?.[0]?.attempts).toBe(3);
    expect(after.oracleDeadLetters ?? []).toHaveLength(0);
  });
});

describe("ldlz: pipeline-health stale thresholds follow the daily cadence", () => {
  it("does not warn while the daily flush is still inside one cycle", async () => {
    vi.useRealTimers();
    const { obj } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.now() - 25 * 60 * 60 * 1000,
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });
    const { body } = await callDOGetWithAdmin(obj, "/pipeline-health");
    expect(body.reasons ?? []).not.toContain("flush_delayed");
    expect(body.reasons ?? []).not.toContain("flush_stale");
  });

  it("goes critical past two missed cycles", async () => {
    vi.useRealTimers();
    const { obj } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.now() - 50 * 60 * 60 * 1000,
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });
    const { body } = await callDOGetWithAdmin(obj, "/pipeline-health");
    expect(body.status).toBe("critical");
    expect(body.reasons ?? []).toContain("flush_stale");
  });

  it("migrates instances that still hold the old 6h/24h defaults", async () => {
    vi.useRealTimers();
    const { obj } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.now(),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
      configVersion: 2,
      configHealthWarnStaleMs: 6 * 60 * 60 * 1000,
      configHealthCriticalStaleMs: 24 * 60 * 60 * 1000,
    });
    const { body } = await callDOGetWithAdmin(obj, "/pipeline-health");
    const thresholds = body.thresholds as Record<string, unknown>;
    expect(thresholds.warnStaleMs).toBe(26 * 60 * 60 * 1000);
    expect(thresholds.criticalStaleMs).toBe(48 * 60 * 60 * 1000);
  });

  it("keeps genuinely custom stale thresholds through the migration", async () => {
    vi.useRealTimers();
    const { obj } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.now(),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
      configVersion: 2,
      configHealthWarnStaleMs: 1000,
      configHealthCriticalStaleMs: 2000,
    });
    const { body } = await callDOGetWithAdmin(obj, "/pipeline-health");
    const thresholds = body.thresholds as Record<string, unknown>;
    expect(thresholds.warnStaleMs).toBe(1000);
    expect(thresholds.criticalStaleMs).toBe(2000);
  });
});

// ---------------------------------------------------------------------------
// 0k86: payload-size cap — a batch whose serialized envelope exceeds the D1
// archive cap fails IDENTICALLY on every attempt. Classify that error and
// dead-letter the queued batch immediately instead of burning all
// MAX_BATCH_ATTEMPTS retries on a guaranteed-to-fail write.
// ---------------------------------------------------------------------------
describe("0k86: payload-size cap fast-fail", () => {
  it("dead-letters the queued head batch on the FIRST payload_too_large failure", async () => {
    vi.setSystemTime(new Date("2026-10-27T00:30:00.000Z"));
    archiveBatchMock.mockResolvedValue({ ok: false, error: "payload_too_large" });
    const { obj, state } = makeDO({
      buffer: [],
      pendingBatches: [makePendingBatch("oversize-1", 2, 1)], // attempts < MAX
      lastFlushAt: Date.parse("2026-10-26T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    const after = state.storage.dump() as {
      pendingBatches?: unknown[];
      oracleDeadLetters?: Array<{ batchId: string; lastError?: string }>;
      deadLetteredBatchesTotal?: number;
    };
    expect(after.pendingBatches ?? []).toHaveLength(0);
    expect(after.oracleDeadLetters?.[0]?.batchId).toBe("oversize-1");
    expect(after.oracleDeadLetters?.[0]?.lastError).toContain("payload_too_large");
    expect(after.deadLetteredBatchesTotal).toBe(1);
  });

  it("stashes a fresh oversize flush once, then dead-letters it on the next cycle", async () => {
    vi.setSystemTime(new Date("2026-10-27T00:30:00.000Z"));
    archiveBatchMock.mockResolvedValue({ ok: false, error: "payload_too_large" });
    // Seed a buffer big enough that the flush path builds a batch from it.
    const events = Array.from({ length: 3 }, (_, i) => ({
      seq: i + 1,
      type: "download_start",
      timestamp: Date.parse("2026-10-26T23:00:00.000Z") + i * 1000,
      browser: "chrome",
      os: "mac",
      country: "US",
      language: "en",
      version: "1.9.3",
      success: 1,
      weightedCount: 1,
    }));
    const { obj, state } = makeDO({
      buffer: events,
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-26T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    const after = state.storage.dump() as {
      pendingBatches?: Array<{ batch: { batchId: string }; attempts?: number }>;
      oracleDeadLetters?: unknown[];
    };
    expect(after.pendingBatches).toHaveLength(1);
    expect(after.oracleDeadLetters ?? []).toHaveLength(0);

    // Next alarm: the stashed batch flushes as the queued head and must
    // dead-letter immediately on the size error.
    archiveBatchMock.mockResolvedValue({ ok: false, error: "payload_too_large" });
    vi.setSystemTime(new Date("2026-10-28T00:30:00.000Z"));
    await obj.alarm();
    const final = state.storage.dump() as {
      pendingBatches?: unknown[];
      oracleDeadLetters?: Array<{ batchId: string; lastError?: string }>;
    };
    expect(final.pendingBatches ?? []).toHaveLength(0);
    expect(final.oracleDeadLetters?.[0]?.lastError).toContain("payload_too_large");
  });
});

// ---------------------------------------------------------------------------
// ic4n follow-up: the DO alarm is a single shared bus (daily flush, retry
// backoffs, telemetry retries, changelog sync). scheduleRetry must arm
// earliest-wins like every other writer — clobbering an already-armed
// earlier alarm delays or loses that machine's transition.
// ---------------------------------------------------------------------------
describe("alarm arming discipline: earliest-wins everywhere", () => {
  function flushFailureDO() {
    archiveBatchMock.mockResolvedValue({ ok: false, error: "d1_unavailable" });
    return makeDO({
      buffer: [],
      pendingBatches: [makePendingBatch("retry-1", 1, 1)], // attempts < MAX: ladder, not dead-letter
      lastFlushAt: Date.parse("2026-10-27T00:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });
  }

  it("keeps an earlier armed alarm when a flush failure schedules a later retry", async () => {
    vi.setSystemTime(new Date("2026-10-27T00:30:00.000Z"));
    const { obj, state } = flushFailureDO();
    // A machine armed the alarm 30s from now (e.g. a telemetry retry);
    // scheduleRetry's first-step backoff is 60s — strictly later.
    const preArmed = Date.now() + 30_000;
    await state.storage.setAlarm(preArmed);

    await obj.alarm(); // flush fails -> scheduleRetry

    expect(await state.storage.getAlarm()).toBe(preArmed);
    const after = state.storage.dump() as { retryState?: { nextRetryAt?: number } };
    expect(after.retryState?.nextRetryAt).toBe(Date.now() + 60_000); // ladder recorded, arming deferred
  });

  it("arms the retry backoff when no alarm is scheduled", async () => {
    vi.setSystemTime(new Date("2026-10-27T00:30:00.000Z"));
    const { obj, state } = flushFailureDO();

    await obj.alarm();

    expect(await state.storage.getAlarm()).toBe(Date.now() + 60_000);
  });

  it("takes the earlier retry time when the armed alarm is later", async () => {
    vi.setSystemTime(new Date("2026-10-27T00:30:00.000Z"));
    const { obj, state } = flushFailureDO();
    const later = Date.now() + 6 * 60 * 60 * 1000; // an armed 6h-out alarm
    await state.storage.setAlarm(later);

    await obj.alarm();

    expect(await state.storage.getAlarm()).toBe(Date.now() + 60_000);
  });
});

// ---------------------------------------------------------------------------
// 7d1o: an earlier unrelated alarm (changelog sync, midnight catch-up)
// consumes the DO's single alarm slot, and alarm() used to re-arm ONLY the
// midnight flush at its end. A retry already recorded with a future
// due-time — extension archive or website telemetry — then silently slips
// to the midnight catch-up, delaying flushed data by up to ~24h. alarm()
// must re-arm the earliest still-future retry due-time before returning.
// ---------------------------------------------------------------------------
describe("7d1o: alarm() re-arms pending retry due-times it skipped", () => {
  it("re-arms a recorded extension retry whose due-time is still future", async () => {
    vi.setSystemTime(new Date("2026-10-27T01:30:00.000Z")); // flushed today, outside hour 0
    const retryAt = Date.now() + 30 * 60 * 1000;
    const { obj, state } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-27T00:15:00.000Z"),
      retryState: { consecutiveFailures: 1, nextRetryAt: retryAt },
      configMaxBufferSize: 50000,
    });

    await obj.alarm();

    expect(await state.storage.getAlarm()).toBe(retryAt);
  });

  it("re-arms the earliest website telemetry batch retry after a skipped alarm", async () => {
    vi.setSystemTime(new Date("2026-10-27T01:30:00.000Z"));
    const retryAt = Date.now() + 5 * 60 * 1000;
    const { obj, state } = makeDO({
      buffer: [],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-27T00:15:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configMaxBufferSize: 50000,
    });
    state.storage.seed("analytics_website_telemetry", {
      websiteTelemetryQueue: [
        {
          schemaVersion: 1,
          batchId: "ws-retry",
          correlationId: "c-7d1o",
          generatedAtUtc: Date.now() - 60 * 60 * 1000,
          sessionId: "visitor-session-7d1o",
          pagePath: "/classrooms/teacher-name",
          attempt: 1,
          nextRetryAtUtc: retryAt,
          lastError: "d1_unavailable",
          events: [
            {
              eventId: "e-7d1o",
              eventType: "page_error",
              action: "error",
              placement: "overview",
              meta: { message: "simulated retry backlog" },
            },
          ],
        },
      ],
      websiteTelemetryDeadLetter: [],
    });

    await obj.alarm();

    expect(await state.storage.getAlarm()).toBe(retryAt);
  });

  it("does not re-arm when both retries are already due — alarm() processes them", async () => {
    vi.setSystemTime(new Date("2026-10-27T01:30:00.000Z"));
    const past = Date.now() - 1000;
    const { obj, state } = makeDO({
      buffer: [makeEvent(1)],
      pendingBatches: [],
      lastFlushAt: Date.parse("2026-10-27T00:15:00.000Z"),
      retryState: { consecutiveFailures: 1, nextRetryAt: past },
      configMaxBufferSize: 50000,
    });

    await obj.alarm(); // due retry is processed by the existing paths

    // No future due-time left: the midnight catch-up is the only armed alarm.
    const midnight = Date.parse("2026-10-28T00:15:00.000Z");
    expect(await state.storage.getAlarm()).toBe(midnight);
  });
});
