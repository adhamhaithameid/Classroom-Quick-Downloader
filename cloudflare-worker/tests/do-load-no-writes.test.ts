import { afterEach, describe, it, expect, vi } from "vitest";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env } from "../src/types";
import type { DurableObjectState } from "@cloudflare/workers-types";
import type { StoredEvent } from "../src/types";

// The flush-alarm guard below must not depend on real D1 — mock the archive
// the same way tests/do-flush-hardening.test.ts does.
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

// bd v68u: on 2026-12-15 production threw "Exceeded allowed rows written in
// Durable Objects free tier" inside DownloadsDurable.load() during
// construction. Constructing the DO on unchanged state must write nothing:
// zero storage rows (puts) and at most one alarm write per spin-up.
//
// These tests are the reproduction AND the acceptance gate. Storage mock is
// the Map-based pattern from tests/quota-guard.test.ts wrapped with counters.

const STORAGE_KEY = "analytics_state";

class CountingStorage {
  private map = new Map<string, unknown>();
  private alarm: number | null = null;
  puts = 0;
  deletes = 0;
  setAlarmCalls = 0;
  deleteAlarmCalls = 0;
  // bd uta6: simulate the free-tier row-quota lockout (every write throws).
  failWrites = false;
  // bd 06yi: the next N reads throw, as when the daily row quota is spent.
  failReads = 0;

  seed(key: string, value: unknown): void {
    this.map.set(key, value);
  }

  seedAlarm(ts: number): void {
    this.alarm = ts;
  }

  async get<T>(key: string): Promise<T | undefined> {
    if (this.failReads > 0) {
      this.failReads -= 1;
      throw new Error("Exceeded allowed rows read in Durable Objects free tier.");
    }
    return this.map.get(key) as T | undefined;
  }

  async put(key: string, value: unknown): Promise<void> {
    if (this.failWrites) {
      throw new Error("Exceeded allowed rows written in Durable Objects free tier.");
    }
    this.puts += 1;
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.deletes += 1;
    this.map.delete(key);
  }

  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }

  async setAlarm(ts: number): Promise<void> {
    if (this.failWrites) {
      throw new Error("Exceeded allowed rows written in Durable Objects free tier.");
    }
    this.setAlarmCalls += 1;
    this.alarm = ts;
  }

  async deleteAlarm(): Promise<void> {
    this.deleteAlarmCalls += 1;
    this.alarm = null;
  }
}

class MockState {
  storage = new CountingStorage();
  waitUntil(promise: Promise<unknown>): void {
    void promise.catch(() => {});
  }
}

function makeEnv(): Env {
  return { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env;
}

function makeDO(storage: CountingStorage): DownloadsDurable {
  const state = new MockState();
  state.storage = storage;
  return new DownloadsDurable(state as unknown as DurableObjectState, makeEnv());
}

async function awaitLoaded(obj: DownloadsDurable): Promise<void> {
  await (obj as unknown as { loaded: Promise<void> }).loaded;
}

async function forcePersist(obj: DownloadsDurable): Promise<void> {
  await (obj as unknown as { persist(): Promise<void> }).persist();
}

async function coreSnapshot(storage: CountingStorage): Promise<string> {
  return JSON.stringify(await storage.get<unknown>(STORAGE_KEY));
}

// Seed for the auto_github scenario: a fully valid changelogConfig (passes the
// changelogConfigNeedsMigration checks) with auto sync enabled and a future
// nextAutoSyncAt, so load() must NOT treat the schedule as expired.
function autoGithubSeed(now: number): Record<string, unknown> {
  return {
    configVersion: 3,
    changelogConfig: {
      rules: [],
      applyMode: "auto_github",
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 60,
      lastAutoSyncStatus: "ok",
      liveHash: "seed-live-hash",
      markdownSourceUrl:
        "https://raw.githubusercontent.com/adhamhaithameid/Classroom-Quick-Downloader/main/user-friendly-changelog.md",
      markdownHelpUrl:
        "https://raw.githubusercontent.com/adhamhaithameid/Classroom-Quick-Downloader/main/user-friendly-changelog.md",
      lastUpdated: now - 60_000,
      nextAutoSyncAt: now + 30 * 60_000,
    },
  };
}

describe("bd v68u: DO construction on unchanged state writes no storage rows", () => {
  it("empty storage: construction writes nothing", async () => {
    const storage = new CountingStorage();
    const obj = makeDO(storage);

    await awaitLoaded(obj);

    expect(storage.puts).toBe(0);
    expect(storage.deletes).toBe(0);
    expect(storage.setAlarmCalls).toBeLessThanOrEqual(1);
  });

  it("state seeded by one full persist: reload writes nothing", async () => {
    // Produce a genuinely persisted state through the real persist() path.
    const seedStorage = new CountingStorage();
    const seeder = makeDO(seedStorage);
    await awaitLoaded(seeder);
    await forcePersist(seeder);
    expect(seedStorage.puts).toBe(7); // sanity: the seeder wrote the 7 shards

    const storage = new CountingStorage();
    // Copy the persisted shards into a fresh storage so the counters below
    // measure ONLY the second DO's construction.
    for (const key of ["analytics_state", "analytics_buffer", "analytics_pending_batches", "analytics_processed_ids", "analytics_website_telemetry", "analytics_changelog", "analytics_uninstall"]) {
      const value = await seedStorage.get<unknown>(key);
      if (value !== undefined) storage.seed(key, JSON.parse(JSON.stringify(value)));
    }
    const before = await coreSnapshot(storage);

    const obj = makeDO(storage);
    await awaitLoaded(obj);

    expect(storage.puts).toBe(0);
    expect(storage.deletes).toBe(0);
    expect(storage.setAlarmCalls).toBeLessThanOrEqual(1);
    expect(await coreSnapshot(storage)).toBe(before);
  });

  it("auto_github changelog sync with future nextAutoSyncAt: reload writes nothing", async () => {
    // Model the production shape: a mature state that was persisted through
    // the real persist() path (all config fields present), then switched to
    // auto_github sync with a future nextAutoSyncAt. Load must not write.
    const seedStorage = new CountingStorage();
    const seeder = makeDO(seedStorage);
    await awaitLoaded(seeder);
    await forcePersist(seeder);

    const storage = new CountingStorage();
    for (const key of ["analytics_state", "analytics_buffer", "analytics_pending_batches", "analytics_processed_ids", "analytics_website_telemetry", "analytics_changelog", "analytics_uninstall"]) {
      const value = await seedStorage.get<unknown>(key);
      if (value !== undefined) storage.seed(key, JSON.parse(JSON.stringify(value)));
    }
    const seedNextAutoSyncAt = Date.now() + 30 * 60_000;
    const core = (await storage.get<Record<string, unknown>>(STORAGE_KEY)) ?? {};
    core.changelogConfig = {
      ...(core.changelogConfig as Record<string, unknown>),
      applyMode: "auto_github",
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 60,
      lastAutoSyncStatus: "ok",
      nextAutoSyncAt: seedNextAutoSyncAt,
    };
    storage.seed(STORAGE_KEY, core);
    const before = await coreSnapshot(storage);

    const obj = makeDO(storage);
    await awaitLoaded(obj);

    expect(storage.puts).toBe(0);
    expect(storage.deletes).toBe(0);
    expect(storage.setAlarmCalls).toBeLessThanOrEqual(1);
    expect(await coreSnapshot(storage)).toBe(before);
    // The schedule must survive the spin-up unchanged.
    const d = (obj as unknown as { d: { changelogConfig: { nextAutoSyncAt?: number } } }).d;
    expect(d.changelogConfig.nextAutoSyncAt).toBe(seedNextAutoSyncAt);
    // The DO must still be usable after a zero-write load.
    const res = await obj.fetch(new Request("http://do/config", { method: "GET" }));
    expect(res.status).toBe(200);
  });

  it("stale past alarm is re-armed to the earliest schedule without a persist", async () => {
    // Codex P2 on the first cut: a past stored alarm is stale, not an
    // "earlier deadline". scheduleAlarmAtEarliest must treat it as unset —
    // otherwise the midnight scheduler replaces it wholesale and the
    // changelog auto-sync slips by up to a day.
    const seedStorage = new CountingStorage();
    const seeder = makeDO(seedStorage);
    await awaitLoaded(seeder);
    await forcePersist(seeder);

    const storage = new CountingStorage();
    for (const key of ["analytics_state", "analytics_buffer", "analytics_pending_batches", "analytics_processed_ids", "analytics_website_telemetry", "analytics_changelog", "analytics_uninstall"]) {
      const value = await seedStorage.get<unknown>(key);
      if (value !== undefined) storage.seed(key, JSON.parse(JSON.stringify(value)));
    }
    const seedNextAutoSyncAt = Date.now() + 5 * 60_000;
    const core = (await storage.get<Record<string, unknown>>(STORAGE_KEY)) ?? {};
    core.changelogConfig = {
      ...(core.changelogConfig as Record<string, unknown>),
      applyMode: "auto_github",
      autoSyncEnabled: true,
      autoSyncIntervalMinutes: 60,
      lastAutoSyncStatus: "ok",
      nextAutoSyncAt: seedNextAutoSyncAt,
    };
    storage.seed(STORAGE_KEY, core);
    const pastAlarm = Date.now() - 60_000;
    storage.seedAlarm(pastAlarm);

    const obj = makeDO(storage);
    await awaitLoaded(obj);

    // Zero state writes; the stale alarm is re-armed (one write) and the
    // midnight scheduler must not stack a second write past the re-arm
    // unless the sync deadline lands past the next daily flush window.
    expect(storage.puts).toBe(0);
    expect(storage.setAlarmCalls).toBeGreaterThanOrEqual(1);
    expect(storage.setAlarmCalls).toBeLessThanOrEqual(2);
    const nextMidnight = (() => {
      const next = new Date();
      next.setUTCHours(0, 15, 0, 0);
      if (next.getTime() <= Date.now()) next.setUTCDate(next.getUTCDate() + 1);
      return next.getTime();
    })();
    expect(await storage.getAlarm()).toBe(Math.min(seedNextAutoSyncAt, nextMidnight));
    // The schedule survives the spin-up unchanged.
    const d = (obj as unknown as { d: { changelogConfig: { nextAutoSyncAt?: number } } }).d;
    expect(d.changelogConfig.nextAutoSyncAt).toBe(seedNextAutoSyncAt);
  });

  it("a storage write failure during load is deferred, not thrown", async () => {
    // bd uta6: with the free-tier row quota exhausted, every load-time write
    // fails. Construction must survive (serve in-memory state, defer repairs
    // and rollovers) instead of throwing and 502-ing the request path until
    // the daily reset.
    const storage = new CountingStorage();
    storage.failWrites = true;
    // Full production-shaped auto_github config whose nextAutoSyncAt has gone
    // past: the rollover marks it dirty, but the persist cannot land under the
    // quota lockout — load must defer it in-memory instead of throwing.
    const seedNextAutoSyncAt = Date.now() - 60_000;
    storage.seed(STORAGE_KEY, {
      changelogConfig: {
        applyMode: "auto_github",
        autoSyncEnabled: true,
        autoSyncIntervalMinutes: 60,
        lastAutoSyncStatus: "ok",
        liveHash: "seed-hash",
        nextAutoSyncAt: seedNextAutoSyncAt,
      },
    });

    const obj = makeDO(storage);
    await awaitLoaded(obj);

    const res = await obj.fetch(new Request("http://do/health", { method: "GET" }));
    expect(res.status).toBe(200);
    const payload = (await res.json()) as { ok: boolean };
    expect(payload.ok).toBe(true);
    // The rollover still armed the in-memory schedule for the next sync.
    const d = (obj as unknown as { d: { changelogConfig: { nextAutoSyncAt?: number } } }).d;
    expect(d.changelogConfig.nextAutoSyncAt).toBeGreaterThan(Date.now());
    expect(d.changelogConfig.nextAutoSyncAt).not.toBe(seedNextAutoSyncAt);
  });

  it("legacy sparse state repairs exactly once, then loads with zero writes", async () => {
    // Missing-field-filled-by-default may be dirty ONCE, then stable (plan
    // requirement). The second spin-up over the repaired storage must not
    // write anything.
    const storage = new CountingStorage();
    storage.seed(STORAGE_KEY, autoGithubSeed(Date.now()));

    const first = makeDO(storage);
    await awaitLoaded(first);
    expect(storage.puts).toBeLessThanOrEqual(7); // one repair persist at most

    const putsAfterFirst = storage.puts;
    const setAlarmsAfterFirst = storage.setAlarmCalls;

    const second = makeDO(storage);
    await awaitLoaded(second);

    expect(storage.puts).toBe(putsAfterFirst);
    expect(storage.setAlarmCalls).toBe(setAlarmsAfterFirst);
    expect(storage.deletes).toBe(0);
    expect(storage.setAlarmCalls).toBeLessThanOrEqual(1);
  });
});

describe("bd v68u guard: real mutations still persist", () => {
  it("a due flush alarm still writes storage rows", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-24T00:30:00.000Z"));
    const storage = new CountingStorage();
    const event: StoredEvent = {
      status: "success",
      file_type: "pdf",
      browser: "chrome",
      os: "windows",
      ext_version: "1.9.2",
      duration_ms: 100,
      bypass_used: false,
      language: "en",
      timestamp: Date.now(),
      seq: 1,
    };
    storage.seed(STORAGE_KEY, {
      buffer: [event],
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
      configVersion: 3,
    });

    const obj = makeDO(storage);
    await obj.alarm();

    expect(storage.puts).toBeGreaterThan(0);
    vi.useRealTimers();
  });
});

describe("bd 96oi: one alarm write per start, also near the daily flush", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["2026-10-24T12:00:00.000Z", "2026-10-24T12:30:00.000Z"],
    ["2026-10-24T23:50:00.000Z", "2026-10-25T00:15:00.000Z"],
    ["2026-10-25T00:05:00.000Z", "2026-10-25T00:15:00.000Z"],
    ["2026-10-25T00:20:00.000Z", "2026-10-25T00:50:00.000Z"],
  ])("a start at %s arms %s once", async (startsAt, alarmAt) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(startsAt));
    const storage = new CountingStorage();
    storage.seed(STORAGE_KEY, autoGithubSeed(Date.now()));

    await awaitLoaded(makeDO(storage));

    expect(storage.setAlarmCalls).toBe(1);
    expect(new Date((await storage.getAlarm()) ?? 0).toISOString()).toBe(alarmAt);
  });
});

describe("bd 06yi: a failed load is tried again", () => {
  it("answers the next request after storage recovers", async () => {
    const storage = new CountingStorage();
    storage.seed(STORAGE_KEY, { totalDownloads: 41, configVersion: 3 });
    storage.failReads = 1;
    const obj = makeDO(storage);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const res = await obj.fetch(new Request("http://do/health", { method: "GET" }));

    expect(res.status).toBe(200);
    expect((obj as unknown as { d: { totalDownloads: number } }).d.totalDownloads).toBe(41);
  });

  it("requests that arrive together share one new load", async () => {
    const storage = new CountingStorage();
    storage.failReads = 1;
    const obj = makeDO(storage);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const load = vi.spyOn(obj as unknown as { load(): Promise<void> }, "load");

    const health = () => obj.fetch(new Request("http://do/health", { method: "GET" }));
    const all = await Promise.all([health(), health(), health()]);

    expect(all.map((res) => res.status)).toEqual([200, 200, 200]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("still fails the request while storage is down", async () => {
    const storage = new CountingStorage();
    storage.failReads = 1000;
    const obj = makeDO(storage);

    await expect(obj.fetch(new Request("http://do/health"))).rejects.toThrow("rows read");
  });
});

describe("bd cyry: an event writes only the values it changes", () => {
  const SHARDS = ["analytics_state", "analytics_buffer", "analytics_pending_batches", "analytics_processed_ids", "analytics_website_telemetry", "analytics_changelog", "analytics_uninstall"];
  let seq = 0;
  const track = (obj: DownloadsDurable) => {
    seq += 1;
    const event = {
      status: "success", file_type: "pdf", browser: "chrome", os: "windows", ext_version: "1.9.23",
      duration_ms: 100, bypass_used: false, language: "en", timestamp: Date.now(), event_id: `cyry-${seq}`,
    };
    return obj.fetch(new Request("http://do/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: [event], clientBatchId: `cyry-batch-${seq}` }),
    }));
  };

  it("in a burst, and also for the first event after a restart", async () => {
    const storage = new CountingStorage();
    const first = makeDO(storage);
    expect((await track(first)).status).toBe(202);

    let before = storage.puts;
    for (let i = 0; i < 10; i++) expect((await track(first)).status).toBe(202);
    // The totals, the waiting events and the seen ids.
    expect(storage.puts - before).toBeLessThanOrEqual(30);

    const restarted = new CountingStorage();
    for (const key of SHARDS) restarted.seed(key, JSON.parse(JSON.stringify(await storage.get(key))));
    before = restarted.puts;
    expect((await track(makeDO(restarted))).status).toBe(202);
    expect(restarted.puts - before).toBeLessThanOrEqual(3);
  });

  it("does not lose waiting events when only a part of the storage can be read", async () => {
    const storage = new CountingStorage();
    expect((await track(makeDO(storage))).status).toBe(202);
    const waiting = JSON.stringify(await storage.get("analytics_buffer"));

    const read = storage.get.bind(storage);
    let down = true;
    storage.get = (async (key: string) => {
      if (down && key !== STORAGE_KEY) throw new Error("Exceeded allowed rows read");
      return read(key);
    }) as typeof storage.get;
    const obj = makeDO(storage);
    await track(obj).catch(() => undefined);
    down = false;
    expect((await track(obj)).status).toBe(202);

    const kept = (await storage.get("analytics_buffer")) as StoredEvent[];
    expect(kept.slice(0, 1)).toEqual(JSON.parse(waiting));
  });
});
