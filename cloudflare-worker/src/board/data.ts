/**
 * Real numbers for the new dashboard, in the shape of the data block of the
 * prototype. Reads only `daily`, plus one indexed row of the archive.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { HISTORY_START } from "./history";

const DAY_MS = 86_400_000;

// Release day, and the day the version reached half of the users. History
// that `daily` cannot give. Add a line at each release.
const RELEASED = {
  "1.8.7": "2026-10-03", "1.9.1": "2026-10-16", "1.9.2": "2026-10-25", "1.9.3": "2026-10-27",
  "1.9.21": "2026-12-15", "1.9.23": "2026-12-22", "1.9.24": "2026-12-26", "1.9.27": "2026-12-26",
};
const HALF = {
  "1.5.5": "2026-08-17", "1.8.7": "2026-10-04", "1.9.1": "2026-10-17", "1.9.2": "2026-10-25",
  "1.9.3": "2026-10-28", "1.9.21": "2026-12-15", "1.9.23": "2026-12-23", "1.9.27": "2026-12-27",
};
/** A version with fewer files than this has no useful failure rate. */
const MIN_VERSION_FILES = 1000;

type Row = { day: string; kind: string; key: string; ok: number; fail: number };
type Rate = { ok: number; f: number };

const dayMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** `days` is the period on screen; the answer also holds the period before. */
export async function readBoard(db: D1Database, days: number, now: number = Date.now()) {
  // Full days only: today is not complete, and a later day is a wrong clock.
  const today = dayOf(now);
  const last = await db
    .prepare(`SELECT MAX(day) AS day FROM daily WHERE kind = 'total' AND day < ?1`)
    .bind(today)
    .first<{ day: string | null }>();
  const end = last?.day;
  if (!end) return null;
  const from = days > 0 ? dayOf(dayMs(end) - (days * 2 - 1) * DAY_MS) : HISTORY_START;
  const start = from > HISTORY_START ? from : HISTORY_START;
  const [{ results: rows }, { results: rates }, batch] = await Promise.all([
    db.prepare(
      `SELECT day, kind, key, ok, fail FROM daily
       WHERE day >= ?1 AND day < ?2 AND kind NOT IN ('browser_hours', 'version_hours')`,
    ).bind(start, today).all<Row>(),
    db.prepare(
      `SELECT kind, key, SUM(ok) AS ok, SUM(fail) AS fail FROM daily
       WHERE kind IN ('browser_hours', 'version_hours') AND day < ?1 GROUP BY kind, key`,
    ).bind(today).all<Row>(),
    db.prepare(`SELECT MAX(created_at_utc) AS at FROM event_archive WHERE kind = 'extension-batch'`)
      .first<{ at: number | null }>(),
  ]);

  const length = Math.round((dayMs(end) - dayMs(start)) / DAY_MS) + 1;
  const index = (day: string): number => Math.round((dayMs(day) - dayMs(start)) / DAY_MS);
  const series = (): number[] => new Array<number>(length).fill(0);
  const ok = series(), fail = series(), cancel = series(), noise = series(), code = series();
  const web = { install_click: series(), uninstall_view: series() };
  const leftNever = series(), leftKnown = series();
  const leftBands = [0, 0, 0, 0];
  const err: Record<string, number[]> = {};
  const bands = ["0", "1-9", "10-99", "100+"];
  let trust = start;

  for (const row of rows) {
    const i = index(row.day);
    if (i < 0 || i >= length) continue;
    if (row.kind === "total") {
      if (row.key === "files") { ok[i] = row.ok; fail[i] = row.fail; }
      if (row.key === "cancel") cancel[i] = row.ok;
      if (row.key === "noise") noise[i] = row.ok;
      if (row.key === "code") code[i] = row.fail;
    } else if (row.kind === "reason") {
      const reason = row.key.slice(row.key.indexOf("|") + 1);
      (err[reason] ??= series())[i] += row.fail;
    } else if (row.kind === "install_click") {
      web.install_click[i] += row.ok;
    } else if (row.kind === "removed") {
      web.uninstall_view[i] += row.ok;
      const band = bands.indexOf(row.key);
      if (band >= 0) {
        leftBands[band] += row.ok;
        leftKnown[i] += row.ok;
        if (band === 0) leftNever[i] += row.ok;
      }
    } else if (row.kind === "country" && row.day > trust) {
      trust = row.day;
    }
  }

  // Blocks of 7 days, newest first. Only full weeks.
  const weekly = (kind: string, lastDay: string): Array<Record<string, number>> => {
    const weeks = Math.max(0, Math.floor((index(lastDay) + 1) / 7));
    const blocks = Array.from({ length: weeks }, (): Record<string, number> => ({}));
    for (const row of rows) {
      if (row.kind !== kind || row.day > lastDay) continue;
      const block = blocks[Math.floor((index(lastDay) - index(row.day)) / 7)];
      if (block) block[row.key] = (block[row.key] ?? 0) + row.ok;
    }
    return blocks;
  };
  const byKey = (kind: string, min: number): Record<string, Rate> =>
    Object.fromEntries(
      rates.filter((r) => r.kind === kind && r.ok + r.fail >= min).map((r) => [r.key, { ok: r.ok, f: r.fail }]),
    );

  return {
    start, end, trust,
    lastBatch: batch?.at ?? null,
    ok, fail, cancel, noise, code, err,
    dims: {
      browser: weekly("browser", trust),
      os: weekly("system", trust),
      country: weekly("country", trust),
      lang: weekly("language", trust),
      type: weekly("type", end),
    },
    ver: byKey("version_hours", MIN_VERSION_FILES),
    brw: byKey("browser_hours", 5),
    rel: RELEASED,
    half: HALF,
    web,
    leftNever, leftKnown, leftBands,
  };
}
