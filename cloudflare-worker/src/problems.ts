/**
 * PROBLEM REPORTS from the extension (docs/ERROR_REPORTS.md).
 *
 * A report says where in our code something failed, never what the user saw.
 * The worker checks each field against the same shapes as the extension, so a
 * changed client cannot store free text here. D1 keeps one row for each
 * problem, day, version, browser and system: a counter, not a log of people.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { escapeHtml } from "./html-escape";

const MAX_BODY_BYTES = 8_000;
const MAX_PROBLEMS = 10;
/** A flood of made-up problems must not fill the free database. */
const MAX_ROWS_PER_DAY = 500;
const KEEP_DAYS = 90;
const DAY_MS = 86_400_000;

const SHAPES = {
  version: /^\d{1,4}(?:\.\d{1,5}){1,3}$/,
  browser: /^[a-z0-9._-]{1,24}$/,
  os: /^[a-z0-9._-]{1,24}$/,
  place: /^[a-z][a-z0-9.-]{0,39}$/,
  name: /^[A-Za-z][A-Za-z0-9_]{0,39}$/,
  at: /^(?:[\w./-]{1,80}:\d{1,7}:\d{1,9}(?: < |$)){0,3}$/,
};

export interface ProblemEnv {
  SITE_CACHE_DB?: unknown;
  /** Optional: with a project key, each report also goes to PostHog. */
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
}

/** The worker types its D1 binding loosely, so this is the one cast. */
export const problemDatabase = (env: ProblemEnv): D1Database | null => (env.SITE_CACHE_DB as D1Database | undefined) ?? null;

interface Problem {
  place: string;
  name: string;
  at: string;
  count: number;
}

export interface ProblemReport {
  version: string;
  browser: string;
  os: string;
  problems: Problem[];
}

export interface ProblemRow extends Problem {
  day: string;
  version: string;
  browser: string;
  os: string;
  /** Installs that reported it. An install reports a problem once a day. */
  reports: number;
}

const fits = (value: unknown, shape: RegExp): value is string => typeof value === "string" && shape.test(value);

export function parseProblemReport(body: string): ProblemReport | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { version, browser, os, problems } = data ?? {};
  if (!fits(version, SHAPES.version) || !fits(browser, SHAPES.browser) || !fits(os, SHAPES.os)) return null;
  if (!Array.isArray(problems) || problems.length === 0 || problems.length > MAX_PROBLEMS) return null;
  const read: Problem[] = [];
  for (const entry of problems as Array<Record<string, unknown> | null>) {
    const { place, name, at, count } = entry ?? {};
    if (!fits(place, SHAPES.place) || !fits(name, SHAPES.name) || !fits(at, SHAPES.at)) return null;
    read.push({ place, name, at, count: Math.min(1000, Math.max(1, Math.floor(Number(count)) || 1)) });
  }
  return { version, browser, os, problems: read };
}

let schemaReady: Promise<unknown> | null = null;

function ensureSchema(db: D1Database): Promise<unknown> {
  schemaReady ??= db
    .prepare(
      `CREATE TABLE IF NOT EXISTS problems (
         day TEXT NOT NULL, version TEXT NOT NULL, browser TEXT NOT NULL, os TEXT NOT NULL,
         place TEXT NOT NULL, name TEXT NOT NULL, at TEXT NOT NULL,
         reports INTEGER NOT NULL, count INTEGER NOT NULL,
         PRIMARY KEY (day, version, browser, os, place, name, at)
       ) WITHOUT ROWID`,
    )
    .run()
    .catch((error: unknown) => {
      schemaReady = null;
      throw error;
    });
  return schemaReady;
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

export async function storeProblems(db: D1Database, report: ProblemReport, now: number): Promise<void> {
  await ensureSchema(db);
  const day = dayOf(now);
  const today = await db.prepare("SELECT COUNT(*) AS n FROM problems WHERE day = ?1").bind(day).first<{ n: number }>();
  if ((today?.n ?? 0) >= MAX_ROWS_PER_DAY) return;
  const upsert = db.prepare(
    `INSERT INTO problems (day, version, browser, os, place, name, at, reports, count)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8)
     ON CONFLICT DO UPDATE SET reports = reports + 1, count = count + excluded.count`,
  );
  await db.batch(
    report.problems.map((p) => upsert.bind(day, report.version, report.browser, report.os, p.place, p.name, p.at, p.count)),
  );
}

export async function pruneProblems(db: D1Database, now: number): Promise<void> {
  await ensureSchema(db);
  await db.prepare("DELETE FROM problems WHERE day < ?1").bind(dayOf(now - KEEP_DAYS * DAY_MS)).run();
}

/** Newest version first, then the problems that hit most installs. */
export async function readProblems(db: D1Database, days: number, now: number): Promise<ProblemRow[]> {
  await ensureSchema(db);
  const { results } = await db
    .prepare(
      `SELECT MAX(day) AS day, version, browser, os, place, name, at, SUM(reports) AS reports, SUM(count) AS count
       FROM problems WHERE day >= ?1
       GROUP BY version, browser, os, place, name, at ORDER BY reports DESC LIMIT 200`,
    )
    .bind(dayOf(now - days * DAY_MS))
    .all<ProblemRow>();
  return results ?? [];
}

/** PostHog groups by fingerprint. There is no person, so no profile is made. */
export async function forwardToPostHog(env: ProblemEnv, report: ProblemReport): Promise<void> {
  if (!env.POSTHOG_KEY) return;
  await fetch(`${env.POSTHOG_HOST || "https://eu.i.posthog.com"}/batch/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: env.POSTHOG_KEY,
      batch: report.problems.map((p) => ({
        event: "$exception",
        distinct_id: "extension",
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          $exception_list: [{ type: p.name, value: `${p.place} ${p.at}`.trim(), mechanism: { handled: true, synthetic: false } }],
          $exception_fingerprint: `${p.place}|${p.name}|${p.at}`,
          version: report.version,
          browser: report.browser,
          os: report.os,
          count: p.count,
        },
      })),
    }),
  });
}

const answer = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function handleProblemReport(
  request: Request,
  env: ProblemEnv,
  later: (work: Promise<unknown>) => void,
  now = Date.now(),
): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return answer(413, { ok: false });
  const body = await request.text();
  const report = body.length <= MAX_BODY_BYTES ? parseProblemReport(body) : null;
  if (!report) return answer(400, { ok: false });
  const db = problemDatabase(env);
  if (!db) return answer(503, { ok: false });
  try {
    await storeProblems(db, report, now);
  } catch (error) {
    console.error("problem_report_store_failed", error);
    return answer(503, { ok: false });
  }
  later(forwardToPostHog(env, report).catch(() => undefined));
  return answer(200, { ok: true });
}

export function renderProblemsPage(rows: ProblemRow[], days: number, nonce: string): string {
  const cells = (row: ProblemRow) =>
    [row.reports, row.count, row.version, row.browser, row.os, row.place, row.name, row.at || "-", row.day]
      .map((value) => `<td>${escapeHtml(value)}</td>`)
      .join("");
  const heads = ["Installs", "Times", "Version", "Browser", "System", "Place", "Error", "Line in our code", "Last day"];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Extension problems</title><style nonce="${escapeHtml(nonce)}">
:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:76rem;padding:0 1rem}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.5rem .75rem;border-bottom:1px solid #8884}
td:nth-child(8){font-family:ui-monospace,monospace;font-size:.8rem}</style></head><body>
<p><a href="/">Dashboard</a></p><h1>Extension problems, last ${days} days</h1>
<p>Each install reports a problem once a day. To find the source line, run <code>node tools/problem-source.mjs &lt;line&gt;</code>.</p>
${rows.length ? `<div class="scroll"><table><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row)}</tr>`).join("")}</tbody></table></div>` : "<p>No problems were reported.</p>"}
</body></html>`;
}
