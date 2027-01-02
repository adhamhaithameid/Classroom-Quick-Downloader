import { describe, expect, it, vi } from "vitest";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env as DownloadsEnv } from "../src/downloads_do";
import { redactStorageForBackup } from "../src/downloads_do";
import type { DurableObjectState } from "@cloudflare/workers-types";

// SEC-001 (bead d8ve): the public backup lane must never carry material that
// identifies visitors or exposes the admin perimeter. redactStorageForBackup
// strips it at the source for ?redacted=1; the default export keeps full
// fidelity for manual admin curls.

class MockStorage {
  private map = new Map<string, unknown>();

  seed(key: string, value: unknown): void {
    this.map.set(key, value);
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

  async list(): Promise<Map<string, unknown>> {
    return new Map(this.map);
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

  private alarm: number | null = null;
}

class MockState {
  storage = new MockStorage();
  waitUntil = vi.fn((p: Promise<unknown>) => p);
  blockConcurrencyWhile = vi.fn(async (fn: () => Promise<unknown>) => fn);
}

function makeDO(stored: Record<string, unknown>) {
  const state = new MockState();
  for (const [key, value] of Object.entries(stored)) {
    state.storage.seed(key, value);
  }
  const env = {
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
    SITE_CACHE_DB: { fake: "d1" },
  } as unknown as DownloadsEnv;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

function seedCore(): Record<string, unknown> {
  return {
    totalDownloads: 160000,
    totalEvents: 200000,
    loginAttempts: { "203.0.113.9": { attempts: 3, firstAttemptAt: 1 } },
    trackRates: { "203.0.113.9": { count: 7, minute: 4 } },
    websiteEventRates: { "203.0.113.9": { count: 3, minute: 4 } },
    uninstallRates: { "203.0.113.9": { count: 1, minute: 4 } },
    ipCounts: { "203.0.113.9": 12 },
    sessionBindingLastActualPrefix: "203.0.113",
    ipAllowlist: ["203.0.113.9", "198.51.100.4"],
    ipAllowlistEnabled: true,
    ipAllowlistStepUpBypassEnabled: false,
    sessionBindingLastExpectedPrefix: "203.0.113",
    dangerActionAuditLogs: [{ action: "flush", actorIp: "203.0.113.9", atUtc: 2 }],
    burstCounts: { "203.0.113.9": { count: 5, minute: 1 } },
    uninstallSubmissions: [
      {
        submissionId: 1,
        submittedAtUtc: 3,
        reason: "it broke my workflow",
        notes: "classroom dot example com",
        browser: "firefox",
        version: "1.9.1",
        source: "options-page",
      },
    ],
    uninstallSubmissionsTotal: 92,
  };
}

function seedTelemetry(): Record<string, unknown> {
  return {
    websiteTelemetryQueue: [
      {
        schemaVersion: 1,
        batchId: "b1",
        correlationId: "c1",
        generatedAtUtc: 10,
        sessionId: "visitor-session-1",
        pagePath: "/classrooms/teacher-name",
        attempt: 1,
        nextRetryAtUtc: null,
        lastError: null,
        events: [
          {
            eventId: "e1",
            eventType: "page_error",
            action: "error",
            placement: "overview",
            meta: { message: "TypeError at /classrooms/teacher-name" },
          },
        ],
      },
    ],
    websiteTelemetryDeadLetter: [
      {
        batchId: "b0",
        sessionId: "visitor-session-0",
        pagePath: "/pricing",
        events: [],
      },
    ],
  };
}

describe("redactStorageForBackup", () => {
  const install = "3f1c9a52-install-id";
  const storage = {
    analytics_state: {
      ...seedCore(),
      downloadCounts: { [install]: { count: 3, browser: "chrome", updatedAt: 1 } },
      processedCountReports: [`${install}-3`],
      recentCountReports: [{ ts: 1, count: 3, browser: "chrome" }],
      errorRollup: { "x|windows|chrome": { count: 1, lastSeen: 5 } },
      downloadCountsByCountry: { eg: 9, no: 1, is: 2 },
      counters: { byType: { pdf: 20, myfilename: 1 }, byCountry: { eg: 30, no: 4 } },
      configBatchSize: 100,
    },
    analytics_buffer: [{ id: "event-1", timestamp: 1, country: "NO", language: "nb" }],
    analytics_pending_batches: [{ batchId: "p1" }],
    analytics_processed_ids: ["event-1"],
    analytics_uninstall: { uninstallSubmissions: seedCore().uninstallSubmissions },
    analytics_website_telemetry: seedTelemetry(),
    analytics_changelog: { changelog: {}, changelogRevisions: [{ id: "r1", actor: "203.0.113.9" }] },
    some_new_key: { anything: "private" },
  };

  it("keeps an allow list only: a new key is private by default", () => {
    const out = redactStorageForBackup(storage);
    expect(Object.keys(out)).toEqual(["analytics_state"]);
    const text = JSON.stringify(out);
    for (const secret of [install, "event-1", "203.0.113", "visitor-session", "submissionId", "private"]) {
      expect(text).not.toContain(secret);
    }
    const core = out.analytics_state as Record<string, unknown>;
    for (const key of ["uninstallSubmissions", "errorRollup", "loginAttempts", "ipAllowlist"]) {
      expect(core[key], `core.${key} must be gone`).toBeUndefined();
    }
  });

  it("keeps the totals and the settings", () => {
    const core = redactStorageForBackup(storage).analytics_state as Record<string, unknown>;
    expect(core.totalDownloads).toBe(160000);
    expect(core.uninstallSubmissionsTotal).toBe(92);
    expect(core.configBatchSize).toBe(100);
  });

  it("moves groups under 5 to other", () => {
    const core = redactStorageForBackup(storage).analytics_state as Record<string, unknown>;
    expect(core.downloadCountsByCountry).toEqual({ eg: 9, other: 3 });
    expect(core.counters).toEqual({ byType: { pdf: 20, other: 1 }, byCountry: { eg: 30, other: 4 } });
  });
});

describe("GET /admin/storage-export redaction param", () => {
  const stored = {
    analytics_state: seedCore(),
    analytics_website_telemetry: seedTelemetry(),
    analytics_uninstall: { uninstallSubmissions: seedCore().uninstallSubmissions },
  };

  async function exportWith(query: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const { obj } = makeDO(stored);
    const res = await obj.fetch(
      new Request(`http://do/admin/storage-export${query}`, {
        method: "GET",
        headers: { "X-Admin-Secret": "secret" },
      }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it("defaults to full fidelity (manual admin curl keeps everything)", async () => {
    const { status, body } = await exportWith("");
    expect(status).toBe(200);
    expect(body.redacted).toBe(false);
    const core = (body.storage as Record<string, unknown>).analytics_state as Record<
      string,
      unknown
    >;
    expect(core.ipAllowlist).toBeDefined();
    expect(core.loginAttempts).toBeDefined();
    expect(JSON.stringify(body)).toContain("visitor-session-1");
  });

  it("redacted=1 strips every sensitive key and flags the body", async () => {
    const { status, body } = await exportWith("?redacted=1");
    expect(status).toBe(200);
    expect(body.redacted).toBe(true);
    const text = JSON.stringify(body);
    for (const marker of [
      "ipAllowlist",
      "loginAttempts",
      "dangerActionAuditLogs",
      "sessionBindingLastExpectedPrefix",
      "sessionBindingLastActualPrefix",
      "burstCounts",
      "trackRates",
      "websiteEventRates",
      "uninstallRates",
      // JSON key form: the numeric counter ipCountsSize legitimately remains.
      '"ipCounts":',
      // The seed's only IP must vanish entirely once every per-IP map is gone.
      "203.0.113.9",
      "visitor-session-1",
      "/classrooms/teacher-name",
      "it broke my workflow",
      "classroom dot example com",
    ]) {
      expect(text, `redacted export must not contain ${marker}`).not.toContain(marker);
    }
  });

  it("rejects unauthenticated calls", async () => {
    const { obj } = makeDO(stored);
    const res = await obj.fetch(new Request("http://do/admin/storage-export?redacted=1"));
    expect(res.status).toBe(401);
  });
});
