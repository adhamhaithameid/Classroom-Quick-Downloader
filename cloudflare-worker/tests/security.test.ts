import { describe, it, expect, vi } from "vitest";
import {
  createSessionCookieHeader,
  clearSessionCookieHeader,
  createSessionToken,
  verifySessionToken,
  isLocalEnvironment,
} from "../src/index";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env } from "../src/types";
import type { DurableObjectState } from "@cloudflare/workers-types";

const STORAGE_KEY = "analytics_state";
const STORAGE_KEY_BUFFER = "analytics_buffer";
const STORAGE_KEY_BATCHES = "analytics_pending_batches";
const STORAGE_KEY_IDS = "analytics_processed_ids";
const STORAGE_KEY_TELEMETRY = "analytics_website_telemetry";
const STORAGE_KEY_CHANGELOG = "analytics_changelog";

// The DO shards large collections across multiple storage keys (see
// downloads_do.ts SHARDED STATE STORAGE). Tests that inspect persisted state
// must re-assemble it the same way production load() does.
async function readFullState(state: DurableObjectState): Promise<Record<string, unknown>> {
  const [core, buffer, pendingBatches, processedIds, telemetry, changelog] = await Promise.all([
    state.storage.get<Record<string, unknown>>(STORAGE_KEY),
    state.storage.get<unknown>(STORAGE_KEY_BUFFER),
    state.storage.get<unknown>(STORAGE_KEY_BATCHES),
    state.storage.get<unknown>(STORAGE_KEY_IDS),
    state.storage.get<Record<string, unknown>>(STORAGE_KEY_TELEMETRY),
    state.storage.get<Record<string, unknown>>(STORAGE_KEY_CHANGELOG),
  ]);
  const merged: Record<string, unknown> = { ...(core ?? {}) };
  if (buffer !== undefined) merged.buffer = buffer;
  if (pendingBatches !== undefined) merged.pendingBatches = pendingBatches;
  if (processedIds !== undefined) merged.processedIds = processedIds;
  if (telemetry) Object.assign(merged, telemetry);
  if (changelog) Object.assign(merged, changelog);
  return merged;
}

type StoredState = {
  loginAttempts?: Record<string, unknown>;
  buffer?: Array<Record<string, unknown>>;
  ipCountsSize?: number;
  uniqueRequestsToday?: number;
  pendingBatches?: Array<unknown>;
  retryState?: { consecutiveFailures?: number };
  lastFlushAt?: number;
  configMaxBufferSize?: number;
  totalEvents?: number;
  totalSuccess?: number;
  totalFail?: number;
  totalCancelled?: number;
  pendingEvents?: number;
  reqCountToday?: number;
  reqCountDate?: string | null;
  reqDailyCounts?: Record<string, number>;
  counters?: {
    byStatus?: Record<string, number>;
    byType?: Record<string, number>;
    byBrowser?: Record<string, number>;
    byOs?: Record<string, number>;
    byExtVersion?: Record<string, number>;
    byLanguage?: Record<string, number>;
    byCountry?: Record<string, number>;
    byErrorType?: Record<string, number>;
  };
  configHealthWarnPendingBatches?: number;
  configHealthCriticalPendingBatches?: number;
  configHealthWarnFailures?: number;
  configHealthCriticalFailures?: number;
  configHealthWarnStaleMs?: number;
  configHealthCriticalStaleMs?: number;
  configHealthWarnBufferUtil?: number;
  configHealthCriticalBufferUtil?: number;
  deliveryMetrics?: {
    totals?: {
      accepted?: number;
      stored?: number;
      forwarded?: number;
      committed?: number;
    };
    recent?: Array<Record<string, unknown>>;
  };
  failureRollups?: Array<Record<string, unknown>>;
  publicSiteMetricsSnapshot?: {
    slotKey?: string;
    snapshotAtUtc?: number;
    downloads?: number;
    countries?: Array<{ countryCode?: string; count?: number }>;
  } | null;
  websitePublicSyncEnabled?: boolean;
  websiteManualFlushAt?: number | null;
  websiteOverrideEnabled?: boolean;
  websiteOverrideDownloads?: number;
  websiteOverrideCountries?: Array<{ countryCode?: string; count?: number }>;
  websiteTelemetryQueue?: Array<Record<string, unknown>>;
  websiteTelemetryDeadLetter?: Array<Record<string, unknown>>;
  websiteTelemetrySeenEventIds?: string[];
  dangerActionAuditLogs?: Array<Record<string, unknown>>;
};

type TestEvent = {
  id: string;
  status: "success" | "fail" | "cancelled";
  file_type: string;
  browser: string;
  os: string;
  ext_version: string;
  duration_ms: number;
  bypass_used: boolean;
  language: string;
  timestamp: number;
  [key: string]: unknown;
};

class MockStorage {
  private map = new Map<string, unknown>();
  private alarm: number | null = null;

  seed(key: string, value: unknown): void {
    this.map.set(key, value);
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key);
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

  async list(): Promise<Map<string, unknown>> {
    return new Map(this.map);
  }
}

class MockState {
  storage = new MockStorage();
  pending: Promise<unknown>[] = [];

  waitUntil(promise: Promise<unknown>) {
    this.pending.push(promise.catch(() => {}));
  }

  async drain(): Promise<void> {
    await Promise.all(this.pending);
    this.pending = [];
  }
}

function makeDO() {
  const state = new MockState();
  const env: Env = {
    DO_SHARED_SECRET: "secret",
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
  } as Env;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

function makeDOWithStored(stored: StoredState) {
  const state = new MockState();
  state.storage.seed(STORAGE_KEY, stored);
  const env: Env = {
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
  } as Env;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

function makeDOWithEnv(envOverride: Partial<Env>, stored?: StoredState) {
  const state = new MockState();
  if (stored) {
    state.storage.seed(STORAGE_KEY, stored);
  }
  const env: Env = {
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
    ...envOverride,
  } as Env;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

/**
 * Fake D1 binding for archive tests. Records every event_archive row write
 * (batchId, kind, payload JSON) so tests can assert what the flush pipeline
 * archived. `setFail(true)` makes writes throw to exercise retry/DLQ paths.
 */
function makeFakeD1(opts: { fail?: boolean } = {}) {
  const writes: Array<{ batchId: unknown; kind: unknown; payload: string }> = [];
  let fail = opts.fail === true;
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            run: async () => {
              if (sql.includes("INSERT INTO event_archive")) {
                if (fail) throw new Error("d1 unavailable");
                writes.push({ batchId: values[0], kind: values[1], payload: String(values[5]) });
              }
              return { success: true };
            },
          };
        },
      };
    },
    async batch() {
      return [];
    },
  };
  return {
    db: db as unknown as D1Database,
    writes,
    setFail: (value: boolean) => {
      fail = value;
    },
  };
}

function makeEvent(overrides: Partial<TestEvent> = {}): TestEvent {
  const now = Date.now();
  return {
    id: `ext-${now.toString(36)}-abcdef123456`,
    status: "success",
    file_type: "pdf",
    browser: "chrome",
    os: "mac",
    ext_version: "1.0.0",
    duration_ms: 100,
    bypass_used: false,
    language: "en",
    timestamp: now,
    ...overrides,
  };
}

async function callDO(obj: DownloadsDurable, path: string, body: unknown, headers?: Record<string, string>) {
  return obj.fetch(new Request(`http://do${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Secret": "secret",
      ...(headers ?? {}),
    },
    body: JSON.stringify(body),
  }));
}

async function callDOWithoutAdmin(obj: DownloadsDurable, path: string, body: unknown, headers?: Record<string, string>) {
  return obj.fetch(new Request(`http://do${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(headers ?? {}),
    },
    body: JSON.stringify(body),
  }));
}

async function callDORaw(obj: DownloadsDurable, path: string, body: string, headers?: Record<string, string>) {
  return obj.fetch(new Request(`http://do${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(headers ?? {}),
    },
    body,
  }));
}

async function callDOGet(obj: DownloadsDurable, path: string) {
  return obj.fetch(new Request(`http://do${path}`, {
    method: "GET",
  }));
}

async function callDOGetWithAdmin(obj: DownloadsDurable, path: string) {
  return obj.fetch(new Request(`http://do${path}`, {
    method: "GET",
    headers: {
      "X-Admin-Secret": "secret",
    },
  }));
}

describe("Worker security helpers", () => {
  it("detects local environments", () => {
    expect(isLocalEnvironment("localhost")).toBe(true);
    expect(isLocalEnvironment("127.0.0.1")).toBe(true);
    expect(isLocalEnvironment("example.com")).toBe(false);
  });

  it("creates secure cookies for non-local hosts", () => {
    const cookie = createSessionCookieHeader("token", new URL("https://example.com"));
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
  });

  it("creates insecure cookies for localhost", () => {
    const cookie = createSessionCookieHeader("token", new URL("http://localhost"));
    expect(cookie).not.toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    const cleared = clearSessionCookieHeader(new URL("http://localhost"));
    expect(cleared).not.toContain("Secure");
  });

  it("treats ALLOW_INSECURE_COOKIES as a case-insensitive boolean flag", () => {
    const cookie = createSessionCookieHeader("token", new URL("https://example.com"), {
      ALLOW_INSECURE_COOKIES: " TRUE ",
    } as Env);
    expect(cookie).not.toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("verifies and rejects session tokens correctly", async () => {
    const spy = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const token = await createSessionToken("secret", "1.2.3.4");
    expect(await verifySessionToken(token, "secret", "1.2.3.4")).toBe(true);
    expect(await verifySessionToken(token + "x", "secret", "1.2.3.4")).toBe(false);
    expect(await verifySessionToken(token, "secret", "1.2.3.4", "Mozilla/5.0", "optional")).toBe(true);
    expect(await verifySessionToken(token, "secret", "1.2.3.4", "Mozilla/5.0", "strict")).toBe(false);

    spy.mockReturnValue(1_000_000 + 2 * 60 * 60 * 1000);
    expect(await verifySessionToken(token, "secret", "1.2.3.4")).toBe(false);
    spy.mockRestore();
  });

  it("does not invoke optional binding mismatch callbacks for unbound legacy sessions", async () => {
    const mismatchSpy = vi.fn();
    const token = await createSessionToken("secret", "1.2.3.4");

    const ok = await verifySessionToken(
      token,
      "secret",
      "1.2.3.4",
      "Mozilla/5.0",
      "optional",
      { onOptionalBindingMismatch: mismatchSpy },
    );

    expect(ok).toBe(true);
    expect(mismatchSpy).not.toHaveBeenCalled();
  });
});

describe("public site metrics snapshot endpoint", () => {
  it("returns sanitized country-level metrics without leaking internal counters", async () => {
    const { obj } = makeDOWithStored({
      totalDownloads: 1200,
      counters: {
        byCountry: {
          us: 400,
          gb: 220,
          unknown: 99,
          xx: 77,
          u1: 55,
        },
      },
    });

    const res = await callDOGet(obj, "/public/site-metrics");
    expect(res.status).toBe(200);

    const payload = await res.json() as {
      ok: boolean;
      source: string;
      totals?: { downloads?: number; countries?: number };
      countries?: Array<{ countryCode?: string; count?: number }>;
      counters?: unknown;
      schedule?: { refreshHoursUtc?: number[] };
    };

    expect(payload.ok).toBe(true);
    expect(payload.source).toBe("cloudflare-worker");
    expect(payload.totals?.downloads).toBe(1200);
    expect(payload.totals?.countries).toBe(2);
    expect(payload.countries).toEqual([
      { countryCode: "US", count: 400 },
      { countryCode: "GB", count: 220 },
    ]);
    expect(payload.counters).toBeUndefined();
    expect(payload.schedule?.refreshHoursUtc).toEqual([3, 6, 9, 12, 15, 18, 21]);
  });

  it("records session binding mismatches in durable security state", async () => {
    const { obj } = makeDO();

    const recordRes = await callDO(obj, "/auth/session-binding-mismatch", {
      expectedPrefix: "41.33.62.0/24",
      actualPrefix: "41.33.63.0/24",
    });
    expect(recordRes.status).toBe(200);
    const payload = await recordRes.json() as { ok?: boolean; count?: number };
    expect(payload.ok).toBe(true);
    expect(payload.count).toBe(1);

    const statsRes = await callDOGetWithAdmin(obj, "/stats");
    expect(statsRes.status).toBe(200);
    const statsPayload = await statsRes.json() as {
      security?: {
        sessionBindingMismatches?: number;
        lastSessionBindingExpectedPrefix?: string | null;
        lastSessionBindingActualPrefix?: string | null;
      };
    };
    expect(statsPayload.security?.sessionBindingMismatches).toBe(1);
    expect(statsPayload.security?.lastSessionBindingExpectedPrefix).toBe("41.33.62.0/24");
    expect(statsPayload.security?.lastSessionBindingActualPrefix).toBe("41.33.63.0/24");
  });

  it("refreshes snapshots only once per scheduled UTC slot", async () => {
    vi.useFakeTimers();
    try {
      const { obj } = makeDOWithStored({
        totalDownloads: 10,
        counters: {
          byCountry: {
            us: 10,
          },
        },
      });

      vi.setSystemTime(new Date("2026-02-21T04:10:00.000Z"));
      const first = await callDOGet(obj, "/public/site-metrics");
      const firstPayload = await first.json() as { snapshotAtUtc: number };

      vi.setSystemTime(new Date("2026-02-21T04:50:00.000Z"));
      const second = await callDOGet(obj, "/public/site-metrics");
      const secondPayload = await second.json() as { snapshotAtUtc: number };
      expect(secondPayload.snapshotAtUtc).toBe(firstPayload.snapshotAtUtc);

      vi.setSystemTime(new Date("2026-02-21T06:05:00.000Z"));
      const third = await callDOGet(obj, "/public/site-metrics");
      const thirdPayload = await third.json() as { snapshotAtUtc: number };
      expect(thirdPayload.snapshotAtUtc).toBeGreaterThan(firstPayload.snapshotAtUtc);
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports admin website override for public metrics output", async () => {
    const { obj } = makeDOWithStored({
      totalDownloads: 1200,
      counters: {
        byCountry: {
          us: 400,
          gb: 220,
        },
      },
    });

    const overrideRes = await callDO(obj, "/admin/website/override", {
      enabled: true,
      downloads: 777,
      countries: [
        { countryCode: "US", count: 600 },
        { countryCode: "CA", count: 177 },
        { countryCode: "xx", count: 123 },
      ],
    }, { "X-Admin-Secret": "secret" });
    expect(overrideRes.status).toBe(200);

    const publicRes = await callDOGet(obj, "/public/site-metrics");
    expect(publicRes.status).toBe(200);
    const payload = await publicRes.json() as {
      totals?: { downloads?: number; countries?: number };
      dataSource?: string;
      countries?: Array<{ countryCode?: string; count?: number }>;
    };
    expect(payload.dataSource).toBe("override");
    expect(payload.totals?.downloads).toBe(777);
    expect(payload.totals?.countries).toBe(2);
    expect(payload.countries).toEqual([
      { countryCode: "US", count: 600 },
      { countryCode: "CA", count: 177 },
    ]);
  });

  it("allows toggling website auto refresh and forcing flush now", async () => {
    const { obj } = makeDOWithStored({
      totalDownloads: 90,
      counters: { byCountry: { us: 90 } },
    });

    const toggleRes = await callDO(obj, "/admin/website/refresh-toggle", {
      enabled: false,
    }, { "X-Admin-Secret": "secret" });
    expect(toggleRes.status).toBe(200);

    const flushRes = await callDO(obj, "/admin/website/flush-now", {}, { "X-Admin-Secret": "secret" });
    expect(flushRes.status).toBe(200);

    const statusRes = await callDOGetWithAdmin(obj, "/admin/website/status");
    expect(statusRes.status).toBe(200);
    const statusPayload = await statusRes.json() as {
      ok: boolean;
      website?: { refreshEnabled?: boolean; lastManualFlushAtUtc?: number | null };
      publicSnapshot?: { totals?: { downloads?: number } };
    };
    expect(statusPayload.ok).toBe(true);
    expect(statusPayload.website?.refreshEnabled).toBe(false);
    expect(typeof statusPayload.website?.lastManualFlushAtUtc).toBe("number");
    expect(statusPayload.publicSnapshot?.totals?.downloads).toBe(90);
  });

  it("queues website telemetry at ingress without immediate Oracle dependency", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: undefined });
    const ingestRes = await callDOWithoutAdmin(
      obj,
      "/api/public/website/events",
      {
        schemaVersion: "1",
        sessionId: "session-queue-test",
        pagePath: "/overview",
        events: [
          {
            eventId: "evt-phase3-queue-1",
            eventType: "cta",
            action: "install_click",
            placement: "hero_install",
          },
        ],
      },
      {
        "X-Requested-With": "XMLHttpRequest",
      },
    );
    expect(ingestRes.status).toBe(200);
    const ingestPayload = await ingestRes.json() as { ok?: boolean; acceptedCount?: number; rejectedCount?: number };
    expect(ingestPayload.ok).toBe(true);
    expect(ingestPayload.acceptedCount).toBe(1);
    expect(ingestPayload.rejectedCount).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(0);

    const stored = await readFullState(state);
    expect(Array.isArray(stored?.websiteTelemetryQueue)).toBe(true);
    expect(stored?.websiteTelemetryQueue?.length).toBe(1);
    expect(stored?.websiteTelemetryDeadLetter?.length ?? 0).toBe(0);

    vi.unstubAllGlobals();
  });

  it("archives queued website telemetry to the D1 event archive", async () => {
    const fakeD1 = makeFakeD1();
    const { obj } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });

    const ingestRes = await callDOWithoutAdmin(
      obj,
      "/api/public/website/events",
      {
        schemaVersion: "1",
        sessionId: "session-flush-test",
        pagePath: "/overview",
        events: [
          {
            eventId: "evt-phase3-flush-1",
            eventType: "map",
            action: "map_yes",
            placement: "map_prompt_yes",
          },
        ],
      },
      {
        "X-Requested-With": "XMLHttpRequest",
      },
    );
    expect(ingestRes.status).toBe(200);

    const fetchMock = vi.fn(async () => {
      throw new Error("no upstream allowed");
    });
    vi.stubGlobal("fetch", fetchMock);

    const flushRes = await callDO(obj, "/admin/website/flush-now", {}, { "X-Admin-Secret": "secret" });
    expect(flushRes.status).toBe(200);
    const flushPayload = await flushRes.json() as {
      telemetry?: { ok?: boolean; sentEvents?: number; deadLetteredBatches?: number };
    };
    expect(flushPayload.telemetry?.ok).toBe(true);
    expect(flushPayload.telemetry?.sentEvents).toBe(1);
    expect(flushPayload.telemetry?.deadLetteredBatches).toBe(0);
    // The archive is local: no network calls anywhere in the flush path.
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(fakeD1.writes).toHaveLength(1);
    expect(fakeD1.writes[0].kind).toBe("website-events");
    const archivedPayload = JSON.parse(fakeD1.writes[0].payload) as { sessionId?: string; events?: unknown[] };
    expect(archivedPayload.sessionId).toBe("session-flush-test");
    expect(archivedPayload.events).toHaveLength(1);

    const statusRes = await callDOGetWithAdmin(obj, "/admin/website/status");
    expect(statusRes.status).toBe(200);
    const statusPayload = await statusRes.json() as {
      telemetry?: {
        pendingBatches?: number;
        deadLetterBatches?: number;
        retryCount?: number;
        lastBatchCreatedAtUtc?: number | null;
        lastBatchSentAtUtc?: number | null;
        lastBatchAckAtUtc?: number | null;
      };
    };
    expect(statusPayload.telemetry?.pendingBatches).toBe(0);
    expect(statusPayload.telemetry?.deadLetterBatches).toBe(0);
    expect(statusPayload.telemetry?.retryCount).toBe(0);
    expect(typeof statusPayload.telemetry?.lastBatchCreatedAtUtc).toBe("number");
    expect(typeof statusPayload.telemetry?.lastBatchSentAtUtc).toBe("number");
    expect(typeof statusPayload.telemetry?.lastBatchAckAtUtc).toBe("number");

    vi.unstubAllGlobals();
  });

  it("replays website DLQ batches and archives them successfully", async () => {
    const now = Date.now();
    const fakeD1 = makeFakeD1();
    const { obj } = makeDOWithEnv(
      { SITE_CACHE_DB: fakeD1.db },
      {
        websiteTelemetryQueue: [],
        websiteTelemetryDeadLetter: [
          {
            schemaVersion: "1",
            batchId: "ws-dead-letter-1",
            correlationId: "wscorr-dead-letter-1",
            generatedAtUtc: now,
            sessionId: "session-dlq-replay",
            pagePath: "/overview",
            events: [
              {
                eventId: "evt-dlq-replay-1",
                eventType: "cta",
                action: "download_click",
                placement: "hero_download",
                tsUtc: now,
              },
            ],
            attempt: 6,
            nextRetryAtUtc: now + 60_000,
            lastError: "archive timeout",
          },
        ],
      },
    );

    const replayRes = await callDO(obj, "/admin/website/replay-dlq", { limit: 5 }, { "X-Admin-Secret": "secret" });
    expect(replayRes.status).toBe(200);
    const replayPayload = await replayRes.json() as {
      ok?: boolean;
      replayed?: number;
      pendingBatches?: number;
      deadLetterBatches?: number;
    };
    expect(replayPayload.ok).toBe(true);
    expect(replayPayload.replayed).toBe(1);
    expect(replayPayload.pendingBatches).toBe(1);
    expect(replayPayload.deadLetterBatches).toBe(0);

    const flushRes = await callDO(obj, "/admin/website/flush-now", {}, { "X-Admin-Secret": "secret" });
    expect(flushRes.status).toBe(200);
    const flushPayload = await flushRes.json() as {
      telemetry?: {
        ok?: boolean;
        sentEvents?: number;
        deadLetteredBatches?: number;
      };
    };
    expect(flushPayload.telemetry?.ok).toBe(true);
    expect(flushPayload.telemetry?.sentEvents).toBe(1);
    expect(flushPayload.telemetry?.deadLetteredBatches).toBe(0);
    expect(fakeD1.writes).toHaveLength(1);
    expect(fakeD1.writes[0].batchId).toBe("ws-dead-letter-1");
    expect(fakeD1.writes[0].kind).toBe("website-events");

    vi.unstubAllGlobals();
  });
});

describe("Durable Object security behaviors", () => {
  it("checkOnly login attempts do not mutate state", async () => {
    const { obj, state } = makeDO();
    const res = await callDO(obj, "/auth/login-attempt", {
      ip: "1.1.1.1",
      success: false,
      checkOnly: true,
    });
    expect(res.status).toBe(200);
    const stored = await readFullState(state);
    expect(stored?.loginAttempts?.["1.1.1.1"]).toBeUndefined();
  });

  it("locks out after max failed login attempts", async () => {
    const { obj } = makeDO();
    let last;
    for (let i = 0; i < 5; i++) {
      last = await callDO(obj, "/auth/login-attempt", {
        ip: "2.2.2.2",
        success: false,
      });
    }
    const payload = await last!.json() as { allowed: boolean };
    expect(payload.allowed).toBe(false);
  });

  it("should use CF-Connecting-IP not X-Forwarded-For when both present for login attempts", async () => {
    const { obj, state } = makeDO();

    const res = await callDO(obj, "/auth/login-attempt", {
      success: false,
    }, {
      "CF-Connecting-IP": "1.2.3.4",
      "X-Forwarded-For": "10.0.0.1",
    });

    expect(res.status).toBe(200);

    const stored = await readFullState(state);
    const attempts = stored?.loginAttempts as Record<string, { attempts: number, firstAttemptAt: number }> | undefined;

    expect(attempts?.["1.2.3.4"]).toBeDefined();
    expect(attempts?.["1.2.3.4"].attempts).toBe(1);
    expect(attempts?.["10.0.0.1"]).toBeUndefined();
  });

  it("rejects login attempts without admin secret", async () => {
    const { obj } = makeDO();
    const res = await callDOWithoutAdmin(obj, "/auth/login-attempt", {
      ip: "9.9.9.9",
      success: false,
    });
    expect(res.status).toBe(401);
  });

  it("rejects ip allowlist checks without admin secret", async () => {
    const { obj } = makeDO();
    const res = await callDOWithoutAdmin(obj, "/auth/check-ip-allowlist", {
      ip: "1.2.3.4",
    });
    expect(res.status).toBe(401);
  });

  it("strips ip_address before buffering events", async () => {
    const { obj, state } = makeDO();
    const res = await callDO(obj, "/track", {
      events: [makeEvent({ ip_address: "5.5.5.5" })],
    }, { "CF-Connecting-IP": "5.5.5.5" });
    expect(res.status).toBe(202);
    const stored = await readFullState(state);
    expect(stored.buffer?.[0]?.ip_address).toBeUndefined();
    expect(stored.ipCountsSize).toBe(0);
    expect(stored.uniqueRequestsToday).toBe(0);
  });

  it("echoes clientBatchId and returns ackId on /track", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/track", {
      clientBatchId: "client-123",
      events: [makeEvent()],
    });
    expect(res.status).toBe(202);
    const payload = await res.json() as { clientBatchId?: string; ackId?: string };
    expect(payload.clientBatchId).toBe("client-123");
    expect(typeof payload.ackId).toBe("string");
  });

  it("enforces max events per request from config", async () => {
    const { obj } = makeDO();
    await callDO(obj, "/admin/update-config", {
      maxEventsPerRequest: 1,
    }, { "X-Admin-Secret": "secret" });

    const res = await callDO(obj, "/track", {
      events: [makeEvent(), makeEvent()],
    });
    expect(res.status).toBe(400);
  });

  it("compacts when buffer size is constrained by config", async () => {
    const { obj, state } = makeDO();
    await callDO(obj, "/admin/update-config", {
      maxBufferSize: 1,
    }, { "X-Admin-Secret": "secret" });

    const first = await callDO(obj, "/track", { events: [makeEvent()] });
    expect(first.status).toBe(202);
    const second = await callDO(obj, "/track", { events: [makeEvent()] });
    expect(second.status).toBe(202);
    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBeLessThanOrEqual(1);
    expect(stored.pendingBatches?.length ?? 0).toBeGreaterThan(0);
  });

  it("rejects invalid track payloads", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/track", { events: "nope" });
    expect(res.status).toBe(400);
  });

  it("rejects oversized track bodies before parsing", async () => {
    const { obj } = makeDO();
    const bigBody = "a".repeat(5 * 1024 * 1024 + 64);    const res = await callDORaw(obj, "/track", bigBody, {
      "Content-Length": String(bigBody.length),
    });
    expect(res.status).toBe(413);
  });

  it("archives extension batches with the aggregated envelope and no raw events", async () => {
    const fakeD1 = makeFakeD1();
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });
    await callDO(obj, "/track", { events: [makeEvent()] });

    const res = await callDO(obj, "/admin/force-flush", {});
    expect(res.status).toBe(200);

    expect(fakeD1.writes).toHaveLength(1);
    expect(String(fakeD1.writes[0].batchId)).toMatch(/^do-seq/);
    expect(fakeD1.writes[0].kind).toBe("extension-batch");
    const archived = JSON.parse(fakeD1.writes[0].payload) as {
      summary?: unknown;
      timeBuckets?: unknown;
      events?: unknown;
    };
    expect(archived.summary).toBeTruthy();
    expect(archived.timeBuckets).toBeTruthy();
    expect(archived.events).toBeUndefined();

    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBe(0);
    vi.unstubAllGlobals();
  });

  it("marks archived batches with their pipeline batch id", async () => {
    const fakeD1 = makeFakeD1();
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });
    await callDO(obj, "/track", { events: [makeEvent()] });

    const res = await callDO(obj, "/admin/force-flush", {});
    expect(res.status).toBe(200);

    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBe(0);
    expect(stored.pendingBatches?.length ?? 0).toBe(0);
    // The archived row id must equal the batch id the delivery pipeline tracks.
    expect(fakeD1.writes).toHaveLength(1);
    const archivedEnvelope = JSON.parse(fakeD1.writes[0].payload) as { batchId?: string };
    expect(String(fakeD1.writes[0].batchId)).toBe(archivedEnvelope.batchId);
    vi.unstubAllGlobals();
  });

  it("mirrors archived batches to a configured Oracle endpoint without blocking", async () => {
    const fakeD1 = makeFakeD1();
    const { obj, state } = makeDOWithEnv({
      SITE_CACHE_DB: fakeD1.db,
      ORACLE_ENDPOINT: "https://mirror.example",
    });
    await callDO(obj, "/track", { events: [makeEvent()] });

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe("https://mirror.example/ingest-batch");
      expect(new Headers(init?.headers).get("x-do-secret")).toBe("secret");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const res = await callDO(obj, "/admin/force-flush", {});
    expect(res.status).toBe(200);

    // The archive write is authoritative; the mirror is additive.
    expect(fakeD1.writes).toHaveLength(1);
    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBe(0);
    // Mirror counters are tracked for the admin console.
    expect(stored.oracleMirrorForwards).toBe(1);
    expect(stored.oracleMirrorFailures).toBe(0);
    expect(typeof stored.oracleMirrorLastOkAtUtc).toBe("number");
    vi.unstubAllGlobals();
  });

  it("keeps the archive committed when the Oracle mirror is unreachable", async () => {
    const fakeD1 = makeFakeD1();
    const { obj, state } = makeDOWithEnv({
      SITE_CACHE_DB: fakeD1.db,
      ORACLE_ENDPOINT: "https://mirror-down.example",
    });
    await callDO(obj, "/track", { events: [makeEvent()] });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("mirror down");
      }),
    );

    const res = await callDO(obj, "/admin/force-flush", {});
    expect(res.status).toBe(200);

    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBe(0);
    expect(stored.pendingBatches?.length ?? 0).toBe(0);
    expect(fakeD1.writes).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("exports the full DO storage for admins", async () => {
    const { obj } = makeDO();
    // Trigger a persist so the export has content.
    await callDO(obj, "/track", { events: [makeEvent()] });
    const res = await callDOGetWithAdmin(obj, "/admin/storage-export");
    expect(res.status).toBe(200);
    const payload = await res.json() as {
      ok?: boolean;
      keyCount?: number;
      truncated?: boolean;
      storage?: Record<string, unknown>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.truncated).toBe(false);
    expect(payload.storage?.analytics_buffer).toBeDefined();
  });

  it("accepts page_error website events and rejects type/action mismatches", async () => {
    const { obj } = makeDO();

    const okRes = await callDOWithoutAdmin(
      obj,
      "/api/public/website/events",
      {
        schemaVersion: "1",
        sessionId: "session-page-error",
        pagePath: "/overview",
        events: [
          {
            eventId: "evt-page-error-1",
            eventType: "content",
            action: "page_error",
            placement: "global_error",
            meta: { msg: "TypeError: x is not a function" },
          },
        ],
      },
      { "X-Requested-With": "XMLHttpRequest" },
    );
    expect(okRes.status).toBe(200);
    const okPayload = await okRes.json() as { acceptedCount?: number; rejectedCount?: number };
    expect(okPayload.acceptedCount).toBe(1);
    expect(okPayload.rejectedCount).toBe(0);

    // action/type mapping is enforced: page_error must be eventType content.
    const badRes = await callDOWithoutAdmin(
      obj,
      "/api/public/website/events",
      {
        schemaVersion: "1",
        sessionId: "session-page-error-2",
        pagePath: "/overview",
        events: [
          {
            eventId: "evt-page-error-2",
            eventType: "cta",
            action: "page_error",
            placement: "global_error",
          },
        ],
      },
      { "X-Requested-With": "XMLHttpRequest" },
    );
    // Malformed events reject the whole request (request-level contract),
    // unlike per-event partial acceptance.
    expect(badRes.status).toBe(400);
    const badPayload = await badRes.json() as { error?: { code?: string } };
    expect(badPayload.error?.code).toBe('event_action_type_mismatch');
  });

  it("accepts extension runtime_error events and counts them as failures", async () => {
    const { obj, state } = makeDO();
    const res = await callDO(obj, "/track", {
      events: [
        makeEvent({
          status: "fail",
          file_type: "runtime_error",
          error_type: "typeerror_unhandled_rejection",
          source: "background",
        }),
      ],
    });
    expect(res.status).toBe(202);
    const stored = await readFullState(state);
    expect(stored.totalFail).toBe(1);
    expect(stored.counters?.byType?.runtime_error ?? stored.counters?.byType?.["runtime_error"]).toBeDefined();
  });

  it("moves failed archive batches into the pending replay queue", async () => {
    const fakeD1 = makeFakeD1({ fail: true });
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });
    await callDO(obj, "/track", { events: [makeEvent(), makeEvent()] });

    const res = await callDO(obj, "/admin/force-flush", {});
    expect(res.status).toBe(500);

    const stored = await readFullState(state);
    expect(stored.buffer?.length ?? 0).toBe(0);
    expect(stored.pendingBatches?.length ?? 0).toBe(1);
  });

  it("rejects invalid config updates", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/admin/update-config", {
      batchSize: "nope",
    }, { "X-Admin-Secret": "secret" });
    expect(res.status).toBe(400);
    const payload = await res.json() as { error?: string };
    expect(payload.error).toBe("invalid_config");
  });

  it("includes server time and daily flush window in config", async () => {
    const { obj } = makeDO();
    const res = await callDOGet(obj, "/config");
    expect(res.status).toBe(200);
    const payload = await res.json() as { serverTimeUtc?: number; dailyFlushWindowStartUtc?: number; dailyFlushWindowMinutes?: number; committedSeq?: number; healthNotifyIntervalsMs?: { warn?: number; critical?: number } };
    expect(typeof payload.serverTimeUtc).toBe("number");
    expect(payload.dailyFlushWindowStartUtc).toBe(0);
    expect(payload.dailyFlushWindowMinutes).toBe(120);
    expect(typeof payload.committedSeq).toBe("number");
    expect(typeof payload.healthNotifyIntervalsMs?.warn).toBe("number");
    expect(typeof payload.healthNotifyIntervalsMs?.critical).toBe("number");
  });

  it("defaults configMaxRetry to 20 for a fresh DO", async () => {
    const { obj } = makeDO();
    const res = await callDOGet(obj, "/config");
    expect(res.status).toBe(200);
    const payload = await res.json() as { ok?: boolean; maxRetry?: number };
    expect(payload.ok).toBe(true);
    expect(payload.maxRetry).toBe(20);
  });

  it("updates daily flush window config", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/admin/update-config", {
      dailyFlushWindowStartUtc: 3,
      dailyFlushWindowMinutes: 90,
    }, { "X-Admin-Secret": "secret" });
    expect(res.status).toBe(200);
    const payload = await res.json() as { config?: { dailyFlushWindowStartUtc?: number; dailyFlushWindowMinutes?: number } };
    expect(payload.config?.dailyFlushWindowStartUtc).toBe(3);
    expect(payload.config?.dailyFlushWindowMinutes).toBe(90);
  });

  it("updates health notification intervals", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/admin/update-config", {
      healthNotifyIntervalsMs: { warn: 45 * 60 * 1000, critical: 15 * 60 * 1000 },
    }, { "X-Admin-Secret": "secret" });
    expect(res.status).toBe(200);
    const payload = await res.json() as { config?: { healthNotifyIntervalsMs?: { warn?: number; critical?: number } } };
    expect(payload.config?.healthNotifyIntervalsMs?.warn).toBe(45 * 60 * 1000);
    expect(payload.config?.healthNotifyIntervalsMs?.critical).toBe(15 * 60 * 1000);
    const configRes = await callDOGet(obj, "/config");
    const cfgPayload = await configRes.json() as { healthNotifyIntervalsMs?: { warn?: number; critical?: number } };
    expect(cfgPayload.healthNotifyIntervalsMs?.warn).toBe(45 * 60 * 1000);
    expect(cfgPayload.healthNotifyIntervalsMs?.critical).toBe(15 * 60 * 1000);
  });

  it("round-trips health thresholds into stats for dashboard", async () => {
    const { obj } = makeDO();
    const updateRes = await callDO(obj, "/admin/update-config", {
      healthThresholds: {
        warnPendingBatches: 4,
        criticalPendingBatches: 8,
        warnFailures: 2,
        criticalFailures: 4,
        warnStaleMs: 2 * 60 * 60 * 1000,
        criticalStaleMs: 6 * 60 * 60 * 1000,
        warnBufferUtil: 0.75,
        criticalBufferUtil: 0.9,
      },
      healthNotifyIntervalsMs: { warn: 60 * 60 * 1000, critical: 20 * 60 * 1000 },
    }, { "X-Admin-Secret": "secret" });
    expect(updateRes.status).toBe(200);

    const statsRes = await callDOGet(obj, "/stats");
    expect(statsRes.status).toBe(200);
    const payload = await statsRes.json() as { remoteConfig?: { healthThresholds?: Record<string, unknown>; healthNotifyIntervalsMs?: { warn?: number; critical?: number } } };
    expect(payload.remoteConfig?.healthThresholds?.warnPendingBatches).toBe(4);
    expect(payload.remoteConfig?.healthThresholds?.criticalPendingBatches).toBe(8);
    expect(payload.remoteConfig?.healthNotifyIntervalsMs?.warn).toBe(60 * 60 * 1000);
    expect(payload.remoteConfig?.healthNotifyIntervalsMs?.critical).toBe(20 * 60 * 1000);
  });

  it("reports unique country reach in stats without weekly/monthly dashboard counters", async () => {
    const base = new Date();
    base.setUTCHours(0, 0, 0, 0);
    const dateKey = (offset: number) => {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    };

    const stored: StoredState = {
      reqCountDate: dateKey(0),
      reqCountToday: 5,
      reqDailyCounts: {
        [dateKey(0)]: 5,
        [dateKey(-1)]: 4,
        [dateKey(-6)]: 2,
        [dateKey(-7)]: 99,
        [dateKey(-29)]: 1,
        [dateKey(-30)]: 50,
      },
      counters: {
        byCountry: {
          us: 12,
          eg: 3,
          xx: 2,
          unknown: 1,
        },
      },
    };

    const { obj } = makeDOWithStored(stored);
    const statsRes = await callDOGet(obj, "/stats");
    expect(statsRes.status).toBe(200);
    const payload = await statsRes.json() as {
      weeklyRequests?: number;
      monthlyRequests?: number;
      uniqueCountriesAllTime?: number;
    };

    expect(payload.weeklyRequests).toBeUndefined();
    expect(payload.monthlyRequests).toBeUndefined();
    expect(payload.uniqueCountriesAllTime).toBe(2);
  });

  it("persists allowLegacyEvents in config", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/admin/update-config", {
      allowLegacyEvents: false,
    }, { "X-Admin-Secret": "secret" });
    expect(res.status).toBe(200);
    const configRes = await callDOGet(obj, "/config");
    const payload = await configRes.json() as { allowLegacyEvents?: boolean };
    expect(payload.allowLegacyEvents).toBe(false);
  });

  it("returns accepted sequences for track", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/track", { events: [makeEvent()] });
    expect(res.status).toBe(202);
    const payload = await res.json() as { acceptedSeqs?: Array<[string, number]>; committedSeq?: number };
    expect(Array.isArray(payload.acceptedSeqs)).toBe(true);
    expect(typeof payload.committedSeq).toBe("number");
    const seq = payload.acceptedSeqs?.[0]?.[1];
    expect(typeof seq).toBe("number");
  });

  it("accepts future-skewed timestamps by clamping", async () => {
    const { obj } = makeDO();
    const future = Date.now() + 10 * 365 * 24 * 60 * 60 * 1000;
    const res = await callDO(obj, "/track", { events: [makeEvent({ timestamp: future })] });
    expect(res.status).toBe(202);
    const payload = await res.json() as { accepted?: number };
    expect(payload.accepted).toBe(1);
  });

  it("accepts legacy id formats without rejecting", async () => {
    const { obj } = makeDO();
    const res = await callDO(obj, "/track", { events: [makeEvent({ id: "legacy-123456" })] });
    expect(res.status).toBe(202);
  });

  it("accepts legacy events without id when allowLegacyEvents is enabled", async () => {
    const { obj } = makeDO();
    const legacyEvent = { ...makeEvent() } as Record<string, unknown>;
    delete legacyEvent.id;
    const res = await callDO(obj, "/track", { events: [legacyEvent] });
    expect(res.status).toBe(202);
    const payload = await res.json() as { accepted?: number; acceptedIds?: string[] };
    expect(payload.accepted).toBe(1);
    expect(Array.isArray(payload.acceptedIds)).toBe(true);
    expect(payload.acceptedIds?.length ?? 0).toBe(1);
  });

  it("rejects legacy events without id when allowLegacyEvents is disabled", async () => {
    const { obj } = makeDO();
    await callDO(obj, "/admin/update-config", {
      allowLegacyEvents: false,
    }, { "X-Admin-Secret": "secret" });
    const legacyEvent = { ...makeEvent() } as Record<string, unknown>;
    delete legacyEvent.id;
    const res = await callDO(obj, "/track", { events: [legacyEvent] });
    expect(res.status).toBe(202);
    const payload = await res.json() as { accepted?: number; invalid?: number };
    expect(payload.accepted).toBe(0);
    expect(payload.invalid).toBe(1);
  });

  it("rate limits excessive track requests per IP", async () => {
    const { obj } = makeDO();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(new Date("2026-03-01T12:00:00.000Z").getTime());
    let lastStatus = 0;
    for (let i = 0; i < 121; i++) {
      const res = await callDO(obj, "/track", { events: [makeEvent()] }, { "CF-Connecting-IP": "9.9.9.9" });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
    nowSpy.mockRestore();
  });

  it("ignores X-Client-IP when rate limiting /track", async () => {
    const { obj } = makeDO();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(new Date("2026-03-01T12:00:00.000Z").getTime());
    let lastStatus = 0;
    for (let i = 0; i < 121; i++) {
      const res = await callDO(obj, "/track", { events: [makeEvent()] }, {
        "CF-Connecting-IP": "7.7.7.7",
        "X-Client-IP": `1.2.3.${i}`,
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
    nowSpy.mockRestore();
  });

  it("accepts CF-IPCountry fallback for track country", async () => {
    const { obj, state } = makeDO();
    const res = await callDO(obj, "/track", { events: [makeEvent()] }, {
      "CF-Connecting-IP": "3.3.3.3",
      "CF-IPCountry": "GB",
    });
    expect(res.status).toBe(202);
    const stored = await readFullState(state);
    expect(stored.buffer?.[0]?.country).toBe("gb");
  });

  it("applies rollup count to counters", async () => {
    const { obj, state } = makeDO();
    const res = await callDO(obj, "/track", { events: [makeEvent({ count: 3 })] }, {
      "CF-Connecting-IP": "4.4.4.4",
    });
    expect(res.status).toBe(202);
    const stored = await readFullState(state);
    expect(stored.totalEvents).toBe(3);
    expect(stored.counters?.byStatus?.success).toBe(3);
  });

  it("supports IPv4/IPv6 CIDR entries in allowlist", async () => {
    const { obj } = makeDO();
    await callDO(obj, "/admin/ip-allowlist", {
      enabled: true,
      allowlist: ["10.0.0.0/8", "2001:db8::/32"],
    }, { "X-Admin-Secret": "secret" });

    const v4Allowed = await callDO(obj, "/auth/check-ip-allowlist", { ip: "10.1.2.3" });
    const v4Payload = await v4Allowed.json() as { allowed: boolean };
    expect(v4Payload.allowed).toBe(true);

    const v6Allowed = await callDO(obj, "/auth/check-ip-allowlist", { ip: "2001:db8::1" });
    const v6Payload = await v6Allowed.json() as { allowed: boolean };
    expect(v6Payload.allowed).toBe(true);

    const denied = await callDO(obj, "/auth/check-ip-allowlist", { ip: "192.168.1.1" });
    const deniedPayload = await denied.json() as { allowed: boolean };
    expect(deniedPayload.allowed).toBe(false);
  });

  it("persists and exposes step-up bypass setting in allowlist endpoints", async () => {
    const { obj } = makeDO();
    const update = await callDO(obj, "/admin/ip-allowlist", {
      enabled: true,
      allowlist: ["10.0.0.0/8"],
      stepUpBypassEnabled: false,
    }, { "X-Admin-Secret": "secret" });
    expect(update.status).toBe(200);
    const updatePayload = await update.json() as { stepUpBypassEnabled?: boolean };
    expect(updatePayload.stepUpBypassEnabled).toBe(false);

    const read = await callDOGetWithAdmin(obj, "/admin/ip-allowlist");
    expect(read.status).toBe(200);
    const readPayload = await read.json() as { stepUpBypassEnabled?: boolean };
    expect(readPayload.stepUpBypassEnabled).toBe(false);

    const check = await callDO(obj, "/auth/check-ip-allowlist", { ip: "192.168.1.10" });
    expect(check.status).toBe(200);
    const checkPayload = await check.json() as { allowed?: boolean; stepUpBypassEnabled?: boolean };
    expect(checkPayload.allowed).toBe(false);
    expect(checkPayload.stepUpBypassEnabled).toBe(false);
  });

  it("records danger action audit entries for destructive admin actions", async () => {
    const { obj, state } = makeDO();
    const resetRes = await callDO(obj, "/debug/reset", {}, { "X-Admin-Secret": "secret" });
    expect(resetRes.status).toBe(200);

    const stored = await readFullState(state);
    const entries = Array.isArray(stored?.dangerActionAuditLogs) ? stored?.dangerActionAuditLogs : [];
    expect(entries.length).toBeGreaterThan(0);
    const latest = entries[entries.length - 1] as Record<string, unknown>;
    expect(typeof latest.action).toBe("string");
    expect(typeof latest.correlationId).toBe("string");
    expect(latest.path).toBe("/debug/reset");
  });

  it("returns pipeline health status", async () => {
    const { obj } = makeDO();
    const res = await callDOGet(obj, "/pipeline-health");
    expect(res.status).toBe(200);
    const payload = await res.json() as { status?: string; reasons?: string[] };
    expect(payload.status).toBe("ok");
    expect(Array.isArray(payload.reasons)).toBe(true);
  });

  it("notifies webhook on critical pipeline health", async () => {
    const webhookUrl = "https://alert.example.com";
    const fetchSpy = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchSpy);

    const pendingBatch = {
      batch: {
        batchId: "seed",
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
      weightedCount: 0,
      maxSeq: 0,
      attempts: 0,
      createdAt: Date.now() - 30 * 60 * 60 * 1000,
    };
    const { obj, state } = makeDOWithEnv({ ALERT_WEBHOOK_URL: webhookUrl }, {
      pendingBatches: Array.from({ length: 30 }, () => ({ ...pendingBatch })),
      retryState: { consecutiveFailures: 10 },
      lastFlushAt: Date.now() - 48 * 60 * 60 * 1000,
      buffer: [],
      configMaxBufferSize: 50000,
    });

    const res = await callDOGetWithAdmin(obj, "/pipeline-health");
    expect(res.status).toBe(200);
    await state.drain();

    expect(fetchSpy).toHaveBeenCalled();
    const calledUrl = String(fetchSpy.mock.calls[0]?.[0] ?? "");
    expect(calledUrl).toBe(webhookUrl);
    vi.unstubAllGlobals();
  });

  it("warns when pending batches exceed thresholds", async () => {
    const pendingBatch = {
      batch: {
        batchId: "seed",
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
      weightedCount: 0,
      maxSeq: 0,
      attempts: 0,
      createdAt: Date.now() - 7 * 60 * 60 * 1000,
    };
    const { obj } = makeDOWithStored({
      pendingBatches: Array.from({ length: 12 }, () => ({ ...pendingBatch })),
      retryState: { consecutiveFailures: 0 },
      lastFlushAt: Date.now() - 2 * 60 * 60 * 1000,
      buffer: [],
      configMaxBufferSize: 50000,
    });
    const res = await callDOGet(obj, "/pipeline-health");
    const payload = await res.json() as { status?: string; reasons?: string[] };
    expect(payload.status).toBe("warn");
    expect(payload.reasons || []).toContain("pending_batches_elevated");
  });

  it("does not trigger alert webhook from public pipeline-health", async () => {
    const webhookUrl = "https://alert.example.com";
    const fetchSpy = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchSpy);

    const { obj, state } = makeDOWithEnv({ ALERT_WEBHOOK_URL: webhookUrl }, {
      pendingBatches: [],
      retryState: { consecutiveFailures: 0 },
      lastFlushAt: Date.now(),
      buffer: [],
      configMaxBufferSize: 50000,
    });
    const res = await callDOGet(obj, "/pipeline-health");
    expect(res.status).toBe(200);
    await state.drain();

    const webhookCalls = fetchSpy.mock.calls.filter((call) => {
      try {
        const url = new URL(String(call[0] ?? ""));
        return url.hostname === "alert.example.com";
      } catch {
        return false;
      }
    });
    expect(webhookCalls.length).toBe(0);
    vi.unstubAllGlobals();
  });

  it("uses configured pipeline health thresholds", async () => {
    const { obj } = makeDOWithStored({
      configHealthWarnPendingBatches: 2,
      configHealthCriticalPendingBatches: 4,
      configHealthWarnFailures: 1,
      configHealthCriticalFailures: 2,
      configHealthWarnStaleMs: 1000,
      configHealthCriticalStaleMs: 2000,
      configHealthWarnBufferUtil: 0.4,
      configHealthCriticalBufferUtil: 0.6,
      buffer: [],
      pendingBatches: [],
      retryState: { consecutiveFailures: 0 },
      lastFlushAt: Date.now(),
      configMaxBufferSize: 50000,
    });

    // Configured thresholds are admin-only detail: the authenticated view
    // carries them, the public view is reduced to {ok, status, reasons}.
    const adminRes = await callDOGetWithAdmin(obj, "/pipeline-health");
    expect(adminRes.status).toBe(200);
    const payload = await adminRes.json() as { thresholds?: Record<string, unknown> };
    expect(payload.thresholds?.warnPendingBatches).toBe(2);
    expect(payload.thresholds?.criticalPendingBatches).toBe(4);
    expect(payload.thresholds?.warnFailures).toBe(1);
    expect(payload.thresholds?.criticalFailures).toBe(2);
    expect(payload.thresholds?.warnStaleMs).toBe(1000);
    expect(payload.thresholds?.criticalStaleMs).toBe(2000);
    expect(payload.thresholds?.warnBufferUtil).toBe(0.4);
    expect(payload.thresholds?.criticalBufferUtil).toBe(0.6);

    const publicRes = await callDOGet(obj, "/pipeline-health");
    expect(publicRes.status).toBe(200);
    const publicPayload = await publicRes.json() as Record<string, unknown>;
    expect(publicPayload.ok).toBe(true);
    expect(publicPayload.status).toBeDefined();
    expect(publicPayload.thresholds).toBeUndefined();
    expect(publicPayload.pendingBatches).toBeUndefined();
    expect(publicPayload.committedSeq).toBeUndefined();
  });

  it("compacts pending batches when all attempts are non-zero", async () => {
    const pendingBatch = {
      batch: {
        batchId: "seed",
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
      weightedCount: 0,
      maxSeq: 0,
      attempts: 2,
      createdAt: Date.now() - 60 * 1000,
    };
    const stored = {
      pendingBatches: Array.from({ length: 55 }, () => ({ ...pendingBatch })),
      retryState: { consecutiveFailures: 3 },
      lastFlushAt: Date.now() - 8 * 60 * 60 * 1000,
      buffer: [],
      configMaxBufferSize: 50000,
    };
    const { state, obj } = makeDOWithStored(stored);
    await obj.fetch(new Request("http://do/health", { method: "GET" }));
    const next = await readFullState(state);
    expect(next?.pendingBatches?.length ?? 0).toBeLessThanOrEqual(50);
  });

  it("tracks delivery metrics chain and exports failure rollups on flush success", async () => {
    const fakeD1 = makeFakeD1();
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });

    const invalid = await callDO(obj, "/track", { events: "invalid" });
    expect(invalid.status).toBe(400);

    const accepted = await callDO(obj, "/track", {
      events: [makeEvent({ count: 3 })],
    });
    expect(accepted.status).toBe(202);

    const flush = await callDO(obj, "/admin/force-flush", {});
    expect(flush.status).toBe(200);
    const flushPayload = await flush.json() as { ok?: boolean; sent?: number };
    expect(flushPayload.ok).toBe(true);
    expect(flushPayload.sent).toBe(3);

    // The archived envelope carries the delivery chain and the failure rollups.
    // committedCount is still 0 in the payload: the commit stage is recorded
    // locally right after the archive write succeeds.
    expect(fakeD1.writes).toHaveLength(1);
    const archived = JSON.parse(fakeD1.writes[0].payload) as {
      delivery?: { acceptedCount?: number; forwardedCount?: number; committedCount?: number };
      failureLogs?: Array<{ errorCode?: string; sampleCount?: number }>;
    };
    expect(archived.delivery?.acceptedCount).toBe(3);
    expect(archived.delivery?.forwardedCount).toBe(3);
    expect(archived.delivery?.committedCount).toBe(0);
    expect(archived.failureLogs?.some((row) => row.errorCode === "invalid_payload")).toBe(true);

    const stats = await callDOGet(obj, "/stats");
    expect(stats.status).toBe(200);
    const payload = await stats.json() as {
      deliveryMetrics?: {
        totals?: { accepted?: number; stored?: number; forwarded?: number; committed?: number };
        recent?: Array<{ status?: string }>;
      };
      failureSink?: { unsentRollups?: number; totalRollups?: number };
    };
    expect(payload.deliveryMetrics?.totals?.accepted).toBe(3);
    expect(payload.deliveryMetrics?.totals?.stored).toBe(3);
    expect(payload.deliveryMetrics?.totals?.forwarded).toBe(3);
    expect(payload.deliveryMetrics?.totals?.committed).toBe(3);
    expect(payload.deliveryMetrics?.recent?.[0]?.status).toBe("committed");
    expect(payload.failureSink?.totalRollups).toBeGreaterThan(0);
    expect(payload.failureSink?.unsentRollups).toBe(0);

    const stored = await readFullState(state);
    expect(stored?.failureRollups?.every((entry) => Number((entry as { unsentCount?: number }).unsentCount ?? 0) === 0)).toBe(true);
  });

  it("preserves rollup weighted counts in pending replay queue and commits exact sent value", async () => {
    const fakeD1 = makeFakeD1({ fail: true });
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });
    const tracked = await callDO(obj, "/track", {
      events: [makeEvent({ count: 4 })],
    });
    expect(tracked.status).toBe(202);

    const firstFlush = await callDO(obj, "/admin/force-flush", {});
    expect(firstFlush.status).toBe(500);

    const storedAfterFail = await readFullState(state);
    const pending = storedAfterFail?.pendingBatches?.[0] as { weightedCount?: number; batch?: { batchId?: string } } | undefined;
    expect(pending?.weightedCount).toBe(4);
    const pendingBatchId = pending?.batch?.batchId;
    expect(typeof pendingBatchId).toBe("string");

    fakeD1.setFail(false);
    const secondFlush = await callDO(obj, "/admin/force-flush", {});
    expect(secondFlush.status).toBe(200);
    const secondPayload = await secondFlush.json() as { sent?: number };
    expect(secondPayload.sent).toBe(4);

    expect(fakeD1.writes).toHaveLength(1);
    expect(fakeD1.writes[0].batchId).toBe(pendingBatchId);

    const storedAfterSuccess = await readFullState(state);
    expect(storedAfterSuccess?.pendingBatches?.length ?? 0).toBe(0);
    expect(storedAfterSuccess?.pendingEvents ?? -1).toBe(0);
  });

  it("exports new failure rollups while replaying an existing pending batch", async () => {
    const fakeD1 = makeFakeD1({ fail: true });
    const { obj, state } = makeDOWithEnv({ SITE_CACHE_DB: fakeD1.db });
    const tracked = await callDO(obj, "/track", { events: [makeEvent()] });
    expect(tracked.status).toBe(202);

    const firstFlush = await callDO(obj, "/admin/force-flush", {});
    expect(firstFlush.status).toBe(500);

    // Record a new structured failure after the batch has already moved to pending queue.
    const invalid = await callDO(obj, "/track", { events: "invalid" });
    expect(invalid.status).toBe(400);

    const stored = await readFullState(state);
    const pendingBatchId = (
      stored?.pendingBatches?.[0] as { batch?: { batchId?: string } } | undefined
    )?.batch?.batchId;
    expect(typeof pendingBatchId).toBe("string");

    fakeD1.setFail(false);
    const secondFlush = await callDO(obj, "/admin/force-flush", {});
    expect(secondFlush.status).toBe(200);

    expect(fakeD1.writes).toHaveLength(1);
    const archived = JSON.parse(fakeD1.writes[0].payload) as {
      batchId?: string;
      failureLogs?: Array<{ errorCode?: string; sampleCount?: number }>;
    };
    expect(archived.batchId).toBe(pendingBatchId);
    expect(archived.failureLogs?.some((row) => row.errorCode === "invalid_payload")).toBe(true);

    const storedAfter = await readFullState(state);
    expect(storedAfter?.failureRollups?.every((entry) => Number((entry as { unsentCount?: number }).unsentCount ?? 0) === 0)).toBe(true);
  });
});

describe("track dedupe ring sizing (bead nwb4)", () => {
  it("keeps the ring at buffer capacity plus headroom, not a fixed 5000", async () => {
    // A lost HTTP ack replays events that may still sit in the 50k buffer.
    // The old 5000-entry ring evicted their ids after 5000 newer
    // acceptances, so the replay passed dedupe and double-counted.
    const seededIds = Array.from({ length: 6000 }, (_, i) => `evt-seed-${i}`);
    // Seed BEFORE construction: the DO loads its shards in the constructor.
    const state = new MockState();
    // Core blob must exist: load() early-returns on a bare DO before the
    // shard merge. Production persist() always writes both.
    state.storage.seed("analytics_state", { batchSeq: 1 });
    state.storage.seed("analytics_processed_ids", seededIds);
    const obj = new DownloadsDurable(
      state as unknown as DurableObjectState,
      { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env,
    );

    const res = await callDO(obj, "/track", {
      events: [makeEvent({ id: "evt-new-1" })],
    }, { "CF-Connecting-IP": "5.5.5.5" });
    expect(res.status).toBe(202);

    const stored = await readFullState(state);
    const ring = stored?.processedIds as string[];
    expect(ring).toHaveLength(6001);
    // The oldest seeded id survived — it would dedupe a replay.
    expect(ring[0]).toBe("evt-seed-0");
    expect(ring).toContain("evt-new-1");
  });
});
