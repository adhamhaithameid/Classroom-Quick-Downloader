import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadsDurable } from "../src/downloads_do";
import type { Env as DownloadsEnv } from "../src/downloads_do";
import type { DurableObjectState } from "@cloudflare/workers-types";

// Bead 0t1h: website-telemetry dedupe ids must be recorded when the batch
// durably commits to D1 — not when the request is accepted. Recording at
// accept time meant a dead-lettered batch (D1 outage burning the retry
// ladder) kept its ids burned forever: the site's re-sends were rejected as
// duplicates while the data sat dead-lettered.

const STORAGE_KEY = "analytics_state";

vi.mock("../src/event-archive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/event-archive")>();
  return {
    ...actual,
    ensureArchiveSchema: vi.fn(async () => ({ ok: true })),
    archiveBatch: vi.fn(async () => ({ ok: true })),
    pruneArchive: vi.fn(async () => true),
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
  pending: Promise<unknown>[] = [];
  waitUntil(promise: Promise<unknown>) {
    this.pending.push(promise.catch(() => {}));
  }
  async drain(): Promise<void> {
    await Promise.all(this.pending);
    this.pending = [];
  }
}

function makeDO(stored?: Record<string, unknown>) {
  const state = new MockState();
  if (stored) state.storage.seed(STORAGE_KEY, stored);
  const env = {
    DO_SHARED_SECRET: "secret",
    MAX_BATCH_EVENTS: "10000",
    SITE_CACHE_DB: { fake: "d1" },
  } as unknown as DownloadsEnv;
  const obj = new DownloadsDurable(state as unknown as DurableObjectState, env);
  return { obj, state };
}

const PAYLOAD = {
  schemaVersion: "1",
  sessionId: "sess-1",
  pagePath: "/",
  events: [{ eventId: "evt-aaa-001", eventType: "cta", action: "install_click", placement: "hero" }],
};

async function postEvents(
  obj: DownloadsDurable,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await obj.fetch(
    new Request("http://do/api/public/website/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.useFakeTimers();
  archiveBatchMock.mockClear().mockImplementation(async () => ({ ok: true }));
  return () => {
    vi.useRealTimers();
  };
});

describe("website telemetry dedupe records at commit time (bead 0t1h)", () => {
  it("re-accepts an event whose batch dead-lettered — a retry can restore the data", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    const { obj } = makeDO({
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
    });

    // 1. Accept the event — batch queued for D1.
    const first = await postEvents(obj, PAYLOAD);
    expect(first.body.acceptedCount).toBe(1);

    // 2. Burn the retry ladder: head batch one attempt from the cap, D1 down.
    const live = obj as unknown as {
      d: {
        websiteTelemetryQueue: Array<{ attempt: number }>;
      };
    };
    live.d.websiteTelemetryQueue[0]!.attempt = 4; // WEBSITE_TELEMETRY_MAX_RETRY_ATTEMPTS - 1
    archiveBatchMock.mockImplementation(async () => ({ ok: false, error: "d1_down" }));
    await obj.alarm(); // daily flush due → attempt 5 → dead-letter

    expect(live.d.websiteTelemetryQueue).toHaveLength(0);

    // 3. D1 recovers. The site re-sends the same event ids.
    archiveBatchMock.mockImplementation(async () => ({ ok: true }));
    const retry = await postEvents(obj, PAYLOAD);

    // The dead-lettered ids were never committed, so the re-send must be
    // accepted and the data restored — not rejected as duplicates.
    expect(retry.body.acceptedCount).toBe(1);
  });

  it("rejects true duplicates after the batch has committed", async () => {
    vi.setSystemTime(new Date("2026-10-24T05:00:00.000Z"));
    const { obj } = makeDO({
      lastFlushAt: Date.parse("2026-10-23T12:00:00.000Z"),
      retryState: { consecutiveFailures: 0 },
    });

    await postEvents(obj, PAYLOAD);
    await obj.alarm(); // commits the batch to D1 (mock ok)

    const replay = await postEvents(obj, PAYLOAD);
    expect(replay.body.acceptedCount).toBe(0);
  });
});
