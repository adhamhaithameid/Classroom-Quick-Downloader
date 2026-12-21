import { describe, expect, it, vi, beforeEach } from "vitest";
import worker, { clearChangelogMemoForTests } from "../src/index";
import type { Env as WorkerEnv } from "../src/types";
import { TEST_DANGER_PASSWORD, TEST_DO_SHARED_SECRET } from "./helpers/dummy-secrets";

// 2026-12 incident: the Durable Object hit its free-tier request cap, GET
// /changelog failed, and installed extensions retried on every service-worker
// wake. That retry storm exhausted the worker's 100k/day quota by 03:00 UTC.
// GET /changelog must answer 200 { ok: true } without a DO call per request.

function makeEnv(doFetch: (input: RequestInfo | URL) => Promise<Response>): WorkerEnv {
  const namespace = {
    idFromName: (_name: string) => "downloads-id",
    get: (_id: string) => ({ fetch: doFetch }),
  };
  return {
    DOWNLOADS_DO: namespace as unknown as DurableObjectNamespace,
    DO_SHARED_SECRET: TEST_DO_SHARED_SECRET,
    DANGER_PASSWORD: TEST_DANGER_PASSWORD,
    MAX_BATCH_EVENTS: "10000",
  } as WorkerEnv;
}

const ctx = {} as ExecutionContext;
const get = (env: WorkerEnv) =>
  worker.fetch(
    new Request("https://worker.example.com/changelog", { headers: { Origin: "chrome-extension://abc" } }),
    env,
    ctx,
  );
const okBody = JSON.stringify({ ok: true, entries: [{ version: "1.9.21" }] });

describe("GET /changelog quota shield", () => {
  beforeEach(() => clearChangelogMemoForTests());

  it("serves repeat requests from memory without another DO call", async () => {
    const doFetch = vi.fn(async () => new Response(okBody, { status: 200 }));
    const env = makeEnv(doFetch);
    const first = await get(env);
    const second = await get(env);
    expect(first.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, entries: [{ version: "1.9.21" }] });
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(second.headers.get("cache-control")).toMatch(/max-age=\d+/);
    // Extensions fetch cross-origin: every answer needs the public CORS header.
    expect(first.headers.get("access-control-allow-origin")).toBe("*");
    expect(second.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers 200 ok with the last good body when the DO fails", async () => {
    let fail = false;
    const doFetch = vi.fn(async () => {
      if (fail) throw new Error("Exceeded allowed volume of requests in Durable Objects free tier.");
      return new Response(okBody, { status: 200 });
    });
    const env = makeEnv(doFetch);
    await get(env);
    clearChangelogMemoForTests({ keepLastGood: true });
    fail = true;
    const res = await get(env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, entries: [{ version: "1.9.21" }] });
  });

  it("answers 200 ok with empty entries when the DO fails and nothing is cached", async () => {
    const doFetch = vi.fn(async () => new Response("error", { status: 500 }));
    const res = await get(makeEnv(doFetch));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.json()).toMatchObject({ ok: true, entries: [] });
  });

  it("does not call the DO on every request while it is down and nothing is cached", async () => {
    const doFetch = vi.fn(async () => new Response("error", { status: 500 }));
    const env = makeEnv(doFetch);
    await get(env);
    const second = await get(env);
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(await second.json()).toMatchObject({ ok: true, entries: [], meta: { degraded: true } });
  });
});
