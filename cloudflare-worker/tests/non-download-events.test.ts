// filepath: tests/non-download-events.test.ts
import { describe, it, expect } from "vitest";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env } from "../src/types";
import type { DurableObjectState } from "@cloudflare/workers-types";

const STORAGE_KEY = "analytics_state";

// MockStorage/MockState copied from tests/quota-guard.test.ts.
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
    MAX_BATCH_EVENTS: "10000",
  } as Env;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { state, obj };
}

// 2026-12 incident: extension 1.9.21 sends entitlement_check analytics events
// (status "cancelled" when unlicensed). The DO counted every event as a
// download, so the public total jumped from ~1.3k/day to 100k+/day.
type StatsBody = {
  totalEvents: number;
  totalDownloads: number;
  totalSuccess: number;
  totalFail: number;
  totalCancelled: number;
  counters?: { byType?: Record<string, number>; byCountry?: Record<string, number> };
};

const base = {
  browser: "chrome",
  os: "win",
  ext_version: "1.9.21",
  duration_ms: 0,
  bypass_used: false,
  language: "en",
  country: "pk",
};

async function track(obj: DownloadsDurable, events: Array<Record<string, unknown>>, batch: string) {
  const res = await obj.fetch(
    new Request("http://do/track", {
      method: "POST",
      body: JSON.stringify({ events, clientBatchId: batch }),
    }),
  );
  expect(res.status).toBe(202);
}

describe("non-download analytics events", () => {
  it("never count as downloads, successes, fails or countries", async () => {
    const { obj } = makeDO();
    const now = Date.now();
    await track(
      obj,
      [
        { ...base, id: "e1", timestamp: now, status: "cancelled", file_type: "entitlement_check" },
        { ...base, id: "e2", timestamp: now, status: "success", file_type: "engine_router_decision" },
        { ...base, id: "e3", timestamp: now, status: "fail", file_type: "runtime_error" },
        { ...base, id: "e4", timestamp: now, status: "success", file_type: "pdf" },
        { ...base, id: "e5", timestamp: now, status: "fail", file_type: "docx" },
      ],
      "b1",
    );
    const stats = (await (await obj.fetch(new Request("http://do/stats"))).json()) as StatsBody;
    // Accepted and confirmed, but not stored.
    expect(stats.totalEvents).toBe(2);
    expect(stats.totalDownloads).toBe(2);
    expect(stats.totalSuccess).toBe(1);
    expect(stats.totalFail).toBe(1);
    expect(stats.totalCancelled).toBe(0);
    expect(stats.counters?.byType?.entitlement_check).toBeUndefined();
    expect(stats.counters?.byCountry?.pk).toBe(2);
  });

  it("confirms them to the client and keeps them out of the buffer", async () => {
    const { obj, state } = makeDO();
    const res = await obj.fetch(
      new Request("http://do/track", {
        method: "POST",
        body: JSON.stringify({
          events: [{ ...base, id: "noise-1", timestamp: Date.now(), status: "cancelled", file_type: "entitlement_check" }],
        }),
      }),
    );
    expect(res.status).toBe(202);
    const reply = (await res.json()) as { accepted: number; acceptedIds: string[]; committedSeq: number };
    expect(reply).toMatchObject({ accepted: 1, acceptedIds: ["noise-1"], committedSeq: 0 });
    const stats = (await (await obj.fetch(new Request("http://do/stats"))).json()) as StatsBody & { bufferLength?: number };
    expect(stats.totalEvents).toBe(0);
    await state.drain();
    expect(await state.storage.get("analytics_buffer")).toBeUndefined();
  });

  it("corrects an inflated stored total once, on load, without double-subtracting", async () => {
    const state = new MockState();
    state.storage.seed(STORAGE_KEY, {
      totalEvents: 1000,
      totalDownloads: 1000,
      totalSuccess: 300,
      totalFail: 50,
      totalCancelled: 650,
      counters: { byType: { pdf: 300, docx: 50, entitlement_check: 640, runtime_error: 10 } },
    });
    const env = { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env;
    const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
    const stats = (await (await obj.fetch(new Request("http://do/stats"))).json()) as StatsBody;
    expect(stats.totalDownloads).toBe(350);
    // Status counters: runtime errors were fails, router decisions successes,
    // entitlement checks mostly cancelled (unlicensed).
    expect(stats.totalFail).toBe(40);
    expect(stats.totalCancelled).toBe(10);
    // A new entitlement event after the fix must not trigger a second subtraction.
    await track(obj, [{ ...base, id: "n1", timestamp: Date.now(), status: "cancelled", file_type: "entitlement_check" }], "b2");
    await state.drain();
    const again = new DownloadsDurable(state as unknown as DurableObjectState, env);
    const stats2 = (await (await again.fetch(new Request("http://do/stats"))).json()) as StatsBody;
    expect(stats2.totalDownloads).toBe(350);
  });

  it("never runs the correction on state created after the fix (fresh DO)", async () => {
    const state = new MockState();
    const env = { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env;
    const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
    await track(
      obj,
      [
        { ...base, id: "f1", timestamp: Date.now(), status: "cancelled", file_type: "entitlement_check" },
        { ...base, id: "f2", timestamp: Date.now(), status: "success", file_type: "pdf" },
      ],
      "fresh-1",
    );
    await state.drain();
    for (let i = 0; i < 3; i++) {
      const cold = new DownloadsDurable(state as unknown as DurableObjectState, env);
      const stats = (await (await cold.fetch(new Request("http://do/stats"))).json()) as StatsBody;
      expect(stats.totalDownloads).toBe(1);
      expect(stats.totalSuccess).toBe(1);
      await state.drain();
    }
  });

  it("public total keeps every event counted before the fix, then adds only real downloads", async () => {
    // Owner decision 2026-12-21: the public number includes the legacy
    // events (licence checks included) counted before the fix, frozen as an
    // offset, so it cannot keep growing from licence checks.
    const state = new MockState();
    state.storage.seed(STORAGE_KEY, {
      totalEvents: 1000,
      totalDownloads: 1000,
      totalSuccess: 300,
      totalFail: 50,
      totalCancelled: 650,
      counters: { byType: { pdf: 300, docx: 50, entitlement_check: 640, runtime_error: 10 } },
    });
    const env = { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env;
    const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
    const pub = (await (await obj.fetch(new Request("http://do/public/site-metrics"))).json()) as {
      totals: { downloads: number };
    };
    expect(pub.totals.downloads).toBe(1000);
    const stats = (await (await obj.fetch(new Request("http://do/stats"))).json()) as StatsBody;
    expect(stats.totalDownloads).toBe(350);
  });

  it("public total uses the per-install lifetime sum when that is larger", async () => {
    const state = new MockState();
    state.storage.seed(STORAGE_KEY, {
      totalEvents: 10,
      totalDownloads: 10,
      nonDownloadCorrectionV1: true,
      counters: { byType: { pdf: 10 } },
      downloadCounts: {
        a: { count: 700, browser: "chrome", updatedAt: 1 },
        b: { count: 300, browser: "edge", updatedAt: 1 },
      },
    });
    const env = { DO_SHARED_SECRET: "secret", MAX_BATCH_EVENTS: "10000" } as Env;
    const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
    const pub = (await (await obj.fetch(new Request("http://do/public/site-metrics"))).json()) as {
      totals: { downloads: number };
    };
    expect(pub.totals.downloads).toBe(1000);
  });
});
