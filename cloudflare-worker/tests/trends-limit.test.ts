import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { sqliteD1 } from "./helpers/d1-sqlite";

// The public trend read the OLDEST 400 archive rows of 31 days, so with more
// than 400 rows the newest days disappeared from the website.
describe("website download trend", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the newest day when the archive has more than 400 rows", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    const now = new Date();
    now.setUTCHours(12, 0, 0, 0);
    const d1 = sqliteD1();
    const batch = (id: string, ms: number) => {
      const bucketStart = new Date(ms).toISOString();
      d1.archive(id, "extension-batch", ms, {
        timeBuckets: [{ bucketStart, totals: { totalDownloads: 1, totalEvents: 1 } }],
      });
    };
    for (let i = 0; i < 400; i++) batch(`old-${i}`, now.getTime() - 5 * 86_400_000);
    batch("new", now.getTime());
    const kv = new Map<string, string>();
    const env = {
      SITE_CACHE_DB: d1.db,
      SITE_SNAPSHOT_KV: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => void kv.set(k, v) },
      DOWNLOADS_DO: { idFromName: () => 1, get: () => ({ fetch: async () => new Response("{}") }) },
      DO_SHARED_SECRET: "secret",
    };
    await worker.scheduled({ scheduledTime: now.getTime(), cron: "0 * * * *" } as never, env as never, {} as never);
    const trends = JSON.parse(kv.get("site:v1:trends")!) as { daily: Array<{ downloads: number }> };
    expect(trends.daily.at(-1)!.downloads).toBe(1);
  });
});
