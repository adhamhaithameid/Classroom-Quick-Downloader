import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { handleDaily } from "../src/board/message";
import { sqliteD1 } from "./helpers/d1-sqlite";

const NOW = Date.UTC(2027, 0, 10, 12);
let address = 0;

function post(body: unknown, { country = "EG", ip = `10.0.0.${address++}` }: { country?: string; ip?: string } = {}): Request {
  const request = new Request("https://worker.test/daily", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return Object.assign(request, { cf: { country } });
}

const message = {
  v: "2.0.0", vLast: "1.9.40", b: "chrome", form: "computer", lang: "ar", ago: 1, age: 3, often: 2, opened: 1, saw: 1,
  ok: 14, fail: 1, why: { DRIVE_QUOTA: 1, "my secret text": 2 }, kind: { pdf: 9, "Homework 3": 5 }, wait: [10, 3, 1],
  scan: [1, 0, 0, 0], used: ["one", "post", "Class 9B"], off: ["due"], page: "t",
};

const rows = (d1: ReturnType<typeof sqliteD1>, table: string) => d1.rows(`SELECT * FROM ${table}`) as Array<Record<string, unknown>>;

describe("POST /daily", () => {
  it("adds to the sums of both days, with the country of Cloudflare, in at most 5 rows", async () => {
    const d1 = sqliteD1();
    const env = { SITE_CACHE_DB: d1.db };
    await handleDaily(post({ no: 1 }), env, NOW);
    const before = Number((d1.rows("SELECT total_changes() AS n") as Array<{ n: number }>)[0].n);
    expect((await handleDaily(post(message), env, NOW)).status).toBe(204);
    const written = Number((d1.rows("SELECT total_changes() AS n") as Array<{ n: number }>)[0].n) - before;
    expect(written).toBe(5);
    expect(rows(d1, "use_daily")).toMatchObject([
      { day: "2027-01-09", version: "1.9.40", files_ok: 14, files_fail: 1, people_fail: 1, kind_pdf: 9, kind_other: 5, f_one: 1, f_post: 1, page_teacher: 1, wait_fast: 10, active: 0 },
      { day: "2027-01-10", version: "2.0.0", active: 1, age_old: 1, often_3: 1, off_due: 1, files_ok: 0 },
    ]);
    expect(rows(d1, "use_why")).toMatchObject([{ day: "2027-01-09", r_drive_quota: 1, r_other: 2 }]);
    expect(rows(d1, "daily").filter((row) => row.kind !== "said_no")).toMatchObject([
      { kind: "country", key: "eg", ok: 14, fail: 1, people: 1 },
      { kind: "language", key: "ar", people: 1 },
    ]);
    const stored = JSON.stringify(["use_daily", "use_why", "daily"].map((table) => rows(d1, table)));
    expect(stored).not.toMatch(/secret|Homework|Class 9B|10\.0\.0\./);
  });

  it("counts the past once and only without a day of sums", async () => {
    const d1 = sqliteD1();
    const env = { SITE_CACHE_DB: d1.db };
    await handleDaily(post({ v: "2.0.0", b: "edge", form: "computer", lang: "en", past: { saved: 3, level: 7, age: 2, kind: { pdf: 2, nope: 4 } } }), env, NOW);
    expect(rows(d1, "use_past")).toMatchObject([{ day: "2027-01-10", people: 1, saved_3: 1, level_7: 1, age_2: 1, pdf_2: 1 }]);
  });

  it('counts "no" as one number of the day, with no country', async () => {
    const d1 = sqliteD1();
    const env = { SITE_CACHE_DB: d1.db };
    for (let i = 0; i < 2; i += 1) expect((await handleDaily(post({ no: 1 }), env, NOW)).status).toBe(204);
    expect(rows(d1, "daily")).toMatchObject([{ day: "2027-01-10", kind: "said_no", key: "no", people: 2 }]);
    expect(rows(d1, "use_daily")).toEqual([]);
    expect((await handleDaily(post({ no: 1, v: "2.0.0" }), env, NOW)).status).toBe(400);
  });

  it.each([
    ["text in a number field", { ...message, ok: "14 files of Sara" }, 400],
    ["text in a group", { ...message, wait: ["x"] }, 400],
    ["no version", { b: "chrome" }, 400],
    ["not JSON", "hello", 400],
    ["too large", { ...message, pad: "x".repeat(2000) }, 413],
  ])("refuses %s", async (_name, body, status) => {
    expect((await handleDaily(post(body), { SITE_CACHE_DB: sqliteD1().db }, NOW)).status).toBe(status);
  });

  it("limits one address, and stops at 20,000 messages a day", async () => {
    const d1 = sqliteD1();
    const env = { SITE_CACHE_DB: d1.db };
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) statuses.push((await handleDaily(post({ no: 1 }, { ip: "192.0.2.9" }), env, NOW)).status);
    expect([statuses[59], statuses[60]]).toEqual([204, 429]);
    d1.rows("UPDATE daily SET people = 20000 RETURNING people");
    expect((await handleDaily(post(message), env, NOW)).status).toBe(429);
    expect((await handleDaily(post({ no: 1 }), { SITE_CACHE_DB: d1.db, DAILY_LIMIT: { limit: async () => ({ success: false }) } }, NOW)).status).toBe(429);
  });

  it("is a public route of the worker", async () => {
    const d1 = sqliteD1();
    const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined };
    const response = await worker.fetch(post({ no: 1 }), { SITE_CACHE_DB: d1.db } as never, ctx as never);
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});
