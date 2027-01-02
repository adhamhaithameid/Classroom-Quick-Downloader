import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { readBoard } from "../src/board/data";
import { updateDailyHistory } from "../src/board/history";
import { sqliteD1 } from "./helpers/d1-sqlite";

const NOW = Date.UTC(2027, 0, 10);

type Counters = Record<string, Record<string, number>>;
const bucket = (bucketStart: string, counters: Counters) => ({ bucketStart, counters });
const clean = (day: string, extra: Counters = {}) =>
  bucket(`${day}T10:00:00Z`, {
    byStatus: { success: 10, fail: 3, cancelled: 2 },
    byType: { pdf: 14, runtime_error: 1 },
    byBrowser: { chrome: 15 },
    byOs: { windows: 15 },
    byExtVersion: { "1.9.3": 15 },
    byLanguage: { en: 12, xx: 3 },
    byCountry: { eg: 12, no: 3 },
    byErrorType: { user_canceled: 1, size_mismatch: 1, typeerror_global_error: 1 },
    ...extra,
  });

function seeded() {
  const d1 = sqliteD1();
  d1.archive("old-day", "extension-batch", 1, { timeBuckets: [clean("2026-08-16")] });
  d1.archive("clean", "extension-batch", 2, { timeBuckets: [clean("2026-09-01")] });
  d1.archive("noisy", "extension-batch", 3, {
    timeBuckets: [
      bucket("2026-12-20T10:00:00Z", {
        byStatus: { success: 7, cancelled: 500 },
        byType: { pdf: 7, entitlement_check: 500 },
        byCountry: { in: 507 },
        byBrowser: { chrome: 507 },
      }),
    ],
  });
  // After the noise start: splits only when the worker marked the batch.
  d1.archive("unmarked", "extension-batch", 4, { timeBuckets: [clean("2026-12-21")] });
  d1.archive("marked", "extension-batch", 5, { nonDownloadsDropped: true, timeBuckets: [clean("2027-01-05")] });
  const site = (sessionId: string, action: string, meta?: Record<string, unknown>) => ({
    sessionId,
    events: [{ action, placement: "hero_install", tsUtc: Date.UTC(2026, 8, 1, 12), meta }],
  });
  d1.archive("w1", "website-events", 6, site("visitor", "install_click"));
  d1.archive("w2", "website-events", 7, site("https-smoke", "install_click"));
  d1.archive("w3", "website-events", 8, site("v2", "uninstall_view", { version: "1.9.3", attempts: 0 }));
  d1.archive("w4", "website-events", 9, site("v3", "uninstall_view", { version: "1.5.5", attempts: 0 }));
  d1.archive("broken", "extension-batch", 10, "{not json");
  return d1;
}

const DAILY = "SELECT day, kind, key, ok, fail FROM daily ORDER BY day, kind, key";

describe("updateDailyHistory", () => {
  it("keeps downloads only, and no day before 17 August", async () => {
    const { db, rows } = seeded();
    await updateDailyHistory(db, NOW);
    expect(rows("SELECT MIN(day) AS first FROM daily")).toEqual([{ first: "2026-09-01" }]);
    expect(rows("SELECT key, ok, fail FROM daily WHERE day = '2026-09-01' AND kind = 'total' ORDER BY key")).toEqual([
      { key: "cancel", ok: 3, fail: 0 },
      { key: "code", ok: 0, fail: 1 },
      { key: "files", ok: 10, fail: 1 },
    ]);
    expect(rows("SELECT key FROM daily WHERE day = '2026-09-01' AND kind = 'reason' ORDER BY key")).toEqual([
      { key: "1.9.3|size_mismatch" },
      { key: "1.9.3|typeerror_global_error" },
    ]);
  });

  it("splits by browser and country only where licence checks cannot be inside", async () => {
    const { db, rows } = seeded();
    await updateDailyHistory(db, NOW);
    expect(rows("SELECT DISTINCT day FROM daily WHERE kind = 'country' ORDER BY day")).toEqual([
      { day: "2026-09-01" },
      { day: "2027-01-05" },
    ]);
  });

  it("moves country and language groups under 5 to other after three days", async () => {
    const { db, rows } = seeded();
    await updateDailyHistory(db, NOW);
    expect(rows("SELECT kind, key, ok FROM daily WHERE day = '2026-09-01' AND kind IN ('country','language') ORDER BY kind, key")).toEqual([
      { kind: "country", key: "eg", ok: 12 },
      { kind: "country", key: "other", ok: 3 },
      { kind: "language", key: "en", ok: 12 },
      { kind: "language", key: "other", ok: 3 },
    ]);
  });

  it("counts visitors, not the CI smoke session", async () => {
    const { db, rows } = seeded();
    await updateDailyHistory(db, NOW);
    expect(rows("SELECT kind, key, ok FROM daily WHERE kind IN ('install_click','removed') ORDER BY kind, key")).toEqual([
      { kind: "install_click", key: "hero_install", ok: 1 },
      { kind: "removed", key: "0", ok: 1 },
      { kind: "removed", key: "unknown", ok: 1 },
    ]);
  });

  it("changes nothing on a second run, and counts a new batch once", async () => {
    const { db, archive, rows } = seeded();
    await updateDailyHistory(db, NOW);
    const first = rows(DAILY);
    expect(await updateDailyHistory(db, NOW)).toEqual({ batches: 0 });
    expect(rows(DAILY)).toEqual(first);

    archive("late", "extension-batch", 11, { timeBuckets: [clean("2026-09-01")] });
    await Promise.allSettled([updateDailyHistory(db, NOW), updateDailyHistory(db, NOW)]);
    expect(rows("SELECT ok FROM daily WHERE day = '2026-09-01' AND kind = 'total' AND key = 'files'")).toEqual([{ ok: 20 }]);
  });

  it("fills more than one page of the archive", async () => {
    const d1 = sqliteD1();
    for (let i = 0; i < 450; i++) d1.archive(`b${i}`, "extension-batch", i, { timeBuckets: [clean("2026-09-01")] });
    expect(await updateDailyHistory(d1.db, NOW)).toEqual({ batches: 450 });
    expect(d1.rows("SELECT ok FROM daily WHERE kind = 'total' AND key = 'files'")).toEqual([{ ok: 4500 }]);
  });
});

describe("wrong clocks and part days", () => {
  it("moves a day after the arrival of the batch back to the arrival day", async () => {
    const d1 = sqliteD1();
    const arrived = Date.UTC(2026, 8, 3, 12);
    d1.archive("future", "extension-batch", arrived, { timeBuckets: [clean("2027-01-08")] });
    d1.archive("site", "website-events", arrived, {
      events: [{ action: "install_click", placement: "hero_install", tsUtc: Date.UTC(2027, 0, 8) }],
    });
    await updateDailyHistory(d1.db, NOW);
    expect(d1.rows("SELECT DISTINCT day FROM daily")).toEqual([{ day: "2026-09-03" }]);
  });

  it("ends on the last full day: not today, not the future", async () => {
    const d1 = sqliteD1();
    for (const [i, day] of ["2027-01-08", "2027-01-10", "2027-01-12"].entries()) {
      d1.archive(`b${i}`, "extension-batch", i, { timeBuckets: [clean(day)] });
    }
    await updateDailyHistory(d1.db, NOW);
    expect(await readBoard(d1.db, 7, NOW)).toMatchObject({ end: "2027-01-08" });
    expect((await readBoard(d1.db, 0, NOW))!.dims.type[0]).toEqual({ pdf: 14 });
  });

  it("does not count the smoke visits of the deploy workflows", async () => {
    const d1 = sqliteD1();
    for (const [i, sessionId] of ["gha-worker-smoke", "gha-website-smoke"].entries()) {
      d1.archive(`s${i}`, "website-events", i, {
        sessionId,
        events: [{ action: "install_click", placement: "ci", tsUtc: Date.UTC(2026, 8, 1) }],
      });
    }
    await updateDailyHistory(d1.db, NOW);
    expect(d1.rows("SELECT * FROM daily")).toEqual([]);
  });
});

describe("readBoard", () => {
  it("gives one number a day, and a zero for a day with no data", async () => {
    const { db } = seeded();
    await updateDailyHistory(db, NOW);
    const board = (await readBoard(db, 0, NOW))!;
    expect(board).toMatchObject({ start: "2026-08-17", end: "2027-01-05", trust: "2027-01-05", lastBatch: 10 });
    expect(board.ok).toHaveLength(142);
    expect(board.ok[15]).toBe(10);
    expect(board.fail[15]).toBe(1);
    expect(board.ok[0]).toBe(0);
    expect(board.err.size_mismatch[15]).toBe(1);
    expect(board.leftBands).toEqual([1, 0, 0, 0]);
    expect(board.web.uninstall_view[15]).toBe(2);
    expect(board.web.install_click[15]).toBe(1);
    expect(board.brw).toEqual({ chrome: { ok: 20, f: 2 } });
    expect(board.dims.type[0]).toEqual({ pdf: 14 });
  });

  it("holds the asked period and the one before", async () => {
    const { db } = seeded();
    await updateDailyHistory(db, NOW);
    expect((await readBoard(db, 7, NOW))!.ok).toHaveLength(14);
    expect((await readBoard(db, 1, NOW))!.start).toBe("2027-01-04");
  });

  it("is null before the first fill", async () => {
    const { db } = sqliteD1();
    await expect(readBoard(db, 0)).rejects.toThrow();
  });
});

describe("backup export of daily", () => {
  it("keeps the sums, shows no group under 5, and leaves out the last 3 days", async () => {
    const d1 = sqliteD1();
    const recent = new Date().toISOString().slice(0, 10);
    d1.archive("a", "extension-batch", 1, { timeBuckets: [clean("2026-09-01")] });
    d1.archive("b", "extension-batch", 2, { nonDownloadsDropped: true, timeBuckets: [clean(recent)] });
    await updateDailyHistory(d1.db);

    const workflow = readFileSync(join(__dirname, "../../.github/workflows/data-backups.yml"), "utf8");
    const sql = workflow.match(/DAILY_SQL: >-\n((?: {12}.*\n)+)/)![1].replace(/\s+/g, " ");
    const out = d1.rows(sql) as Array<{ day: string; kind: string; key: string; ok: number; fail: number }>;

    const total = (rows: typeof out) => rows.reduce((sum, r) => sum + r.ok + r.fail, 0);
    const table = d1.rows(DAILY) as typeof out;
    expect(total(out)).toBe(total(table.filter((r) => r.day === "2026-09-01")));
    expect(out.every((r) => r.day === "2026-09-01")).toBe(true);
    expect(out.filter((r) => r.kind !== "total" && r.key !== "other" && r.ok + r.fail < 5)).toEqual([]);
  });
});

describe("GET /admin/board", () => {
  const env = (db: unknown) =>
    ({ DO_SHARED_SECRET: "secret", SITE_CACHE_DB: db, DOWNLOADS_DO: { idFromName: () => 1, get: () => ({}) } }) as never;
  const get = (path: string, headers: Record<string, string>, db: unknown) =>
    worker.fetch(new Request(`https://w.example${path}`, { headers }), env(db), {} as never);

  it("refuses a caller who is not signed in", async () => {
    const res = await get("/admin/board", {}, sqliteD1().db);
    expect(res.status).toBe(401);
  });

  it("answers the owner with the real numbers", async () => {
    const { db } = seeded();
    await updateDailyHistory(db, NOW);
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const res = await get("/admin/board?days=7", { "X-Admin-Secret": "secret" }, db);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ end: "2027-01-05", stores: null });
    vi.restoreAllMocks();
  });

  it("says no data before the first fill", async () => {
    const res = await get("/admin/board?since=today", { "X-Admin-Secret": "secret" }, sqliteD1().db);
    expect(await res.json()).toMatchObject({ noData: true });
  });
});
