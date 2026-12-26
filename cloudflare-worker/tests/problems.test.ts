import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/types";

/** A real SQLite database behind the few D1 calls that problems.ts uses. */
function d1() {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql: string, args: unknown[] = []) => {
    const values = Object.fromEntries(args.map((value, i) => [`?${i + 1}`, value])) as Record<string, string | number>;
    const statement = () => db.prepare(sql);
    return {
      bind: (...next: unknown[]) => prepare(sql, next),
      run: async () => statement().run(values),
      first: async () => statement().get(values) ?? null,
      all: async () => ({ results: statement().all(values) }),
    };
  };
  return { db, prepare, batch: async (list: Array<{ run(): Promise<unknown> }>) => { for (const s of list) await s.run(); } };
}

const problem = { place: "engine.start", name: "TypeError", at: "content-scripts/v2_bootstrap.js:1:2345", count: 2 };
const report = { version: "1.9.24", browser: "chrome", os: "win", problems: [problem] };

describe("problem reports", () => {
  let load: () => Promise<typeof import("../src/problems")>;
  let base: ReturnType<typeof d1>;
  const waiting: Promise<unknown>[] = [];
  const post = async (body: unknown, env: object = {}) =>
    (await load()).handleProblemReport(
      new Request("https://worker/problems", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }),
      { SITE_CACHE_DB: base as never, ...env },
      (work) => waiting.push(work),
    );

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    waiting.length = 0;
    base = d1();
    load = () => import("../src/problems");
  });

  it("adds equal reports to one row", async () => {
    expect((await post(report)).status).toBe(200);
    expect((await post(report)).status).toBe(200);
    expect((await post({ ...report, browser: "firefox" })).status).toBe(200);
    const rows = await (await load()).readProblems(base as never, 14, Date.now());
    expect(rows.map((r) => [r.browser, r.reports, r.count])).toEqual([["chrome", 2, 4], ["firefox", 1, 2]]);
  });

  it("refuses free text, other shapes and too much", async () => {
    const bad = [
      "not json", "null", {}, { ...report, version: "x" }, { ...report, browser: "My Browser!" }, { ...report, problems: [] },
      { ...report, problems: Array(11).fill(problem) }, { ...report, problems: [null] },
      { ...report, problems: [{ ...problem, place: "Homework of Sara.pdf" }] },
      { ...report, problems: [{ ...problem, name: "Cannot open file" }] },
      { ...report, problems: [{ ...problem, at: "https://classroom.google.com/u/0" }] },
    ];
    for (const body of bad) expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    expect((await post("x".repeat(9000))).status).toBe(400);
    expect(await (await load()).readProblems(base as never, 14, Date.now())).toEqual([]);
  });

  it("stops at 500 rows a day and forgets old days", async () => {
    const { storeProblems, readProblems, pruneProblems } = await load();
    const now = Date.UTC(2026, 11, 26);
    for (let i = 0; i < 52; i += 1) {
      await storeProblems(base as never, { ...report, problems: Array.from({ length: 10 }, (_, k) => ({ ...problem, place: `p${i}.x${k}` })) }, now);
    }
    expect(base.db.prepare("SELECT COUNT(*) AS n FROM problems").get()).toEqual({ n: 500 });
    await pruneProblems(base as never, now + 91 * 864e5);
    expect(await readProblems(base as never, 200, now)).toEqual([]);
  });

  it("answers 503 when the database is away", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    base.prepare = () => { throw new Error("d1 down"); };
    expect((await post(report)).status).toBe(503);
    expect((await post(report, { SITE_CACHE_DB: undefined })).status).toBe(503);
  });

  it("goes to PostHog only with a key, and a PostHog fault changes nothing", async () => {
    const request = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", request);
    await post(report);
    expect(request).not.toHaveBeenCalled();
    expect((await post(report, { POSTHOG_KEY: "phc_test" })).status).toBe(200);
    await Promise.all(waiting);
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://eu.i.posthog.com/batch/");
    const [event] = JSON.parse(String(init.body)).batch;
    expect(event.event).toBe("$exception");
    expect(event.properties).toMatchObject({ $process_person_profile: false, $geoip_disable: true, version: "1.9.24" });
  });

  it("escapes what it shows", async () => {
    const html = (await load()).renderProblemsPage([{ ...problem, at: "<script>", day: "2026-12-26", version: "1", browser: "b", os: "o", reports: 1 }], 14, "n");
    expect(html).not.toContain("<td><script>");
  });

  it("is open for reports, and the page needs a sign-in", async () => {
    const ctx = { waitUntil: vi.fn() } as unknown as ExecutionContext;
    const env = { SITE_CACHE_DB: base, DOWNLOADS_DO: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("{}") }) } } as unknown as Env;
    const sent = await worker.fetch(new Request("https://worker/problems", { method: "POST", body: JSON.stringify(report) }), env, ctx);
    expect(sent.status).toBe(200);
    const page = await worker.fetch(new Request("https://worker/dashboard/problems"), env, ctx);
    expect(page.status).toBe(302);
  });
});
