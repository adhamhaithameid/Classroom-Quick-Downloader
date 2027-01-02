/**
 * Daily history: one small D1 table of sums, filled from the event archive.
 * The archive drops rows after 400 days; `daily` is never pruned.
 *
 * One function does the first fill and each later one. It reads the archive
 * batches that `daily_seen` does not list yet, so a repeat changes nothing.
 */
import type { D1Database } from "@cloudflare/workers-types";

/** No day before this one: older dates come from wrong device clocks. */
export const HISTORY_START = "2026-08-17";
/** From this day, licence checks flooded the browser and country counts. */
const NOISE_START = "2026-12-15";
/** CI sends these sessions to production to test the route. Not visitors. */
const SMOKE_SESSIONS = ["https-smoke", "gha-worker-smoke", "gha-website-smoke"];

// 15 pages of 200 = 3,000 batches a run, and about 35 of the 50 D1 queries
// that the free plan allows for one invocation.
const PAGE = 200;
const MAX_PAGES = 15;

export const DAILY_SCHEMA = `CREATE TABLE IF NOT EXISTS daily (
     day TEXT, kind TEXT, key TEXT,
     ok INTEGER NOT NULL DEFAULT 0, fail INTEGER NOT NULL DEFAULT 0, people INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (day, kind, key)) WITHOUT ROWID`;

const SCHEMA = [
  DAILY_SCHEMA,
  `CREATE TABLE IF NOT EXISTS daily_seen (batch_id TEXT PRIMARY KEY) WITHOUT ROWID`,
];

type Counts = Record<string, number>;
type Bucket = { bucketStart?: string; counters?: Record<string, Counts | undefined> };
type SiteEvent = { action?: string; placement?: string; tsUtc?: number; meta?: Record<string, unknown> };
type Payload = {
  timeBuckets?: Bucket[];
  nonDownloadsDropped?: boolean;
  events?: SiteEvent[];
  sessionId?: string;
  generatedAtUtc?: number;
};

type Add = (day: string, kind: string, key: string, ok: number, fail?: number) => void;

const NON_DOWNLOADS = ["engine_router_decision", "entitlement_check", "runtime_error"];
const SPLITS = [
  ["browser", "byBrowser"],
  ["system", "byOs"],
  ["language", "byLanguage"],
  ["country", "byCountry"],
  ["version", "byExtVersion"],
] as const;

const num = (value: unknown): number => (typeof value === "number" && value > 0 ? value : 0);
const onlyKey = (counts: Counts | undefined): string | null => {
  const keys = Object.keys(counts ?? {});
  return keys.length === 1 ? keys[0] : null;
};

function addBucket(bucket: Bucket, clean: boolean, add: Add): void {
  const day = String(bucket.bucketStart ?? "").slice(0, 10);
  if (!(day >= HISTORY_START)) return;
  const c = bucket.counters ?? {};
  const status = c.byStatus ?? {};
  const types = c.byType ?? {};
  const errors = c.byErrorType ?? {};
  const licence = num(types.entitlement_check);
  const cancelledByUser = num(errors.user_canceled);
  // Licence checks are "cancelled" (no licence) or "success" (licence).
  const ok = Math.max(
    0,
    num(status.success) - num(types.engine_router_decision) - Math.max(0, licence - num(status.cancelled)),
  );
  const fail = Math.max(0, num(status.fail) - num(types.runtime_error) - cancelledByUser);

  add(day, "total", "files", ok, fail);
  add(day, "total", "cancel", Math.max(0, num(status.cancelled) - licence) + cancelledByUser);
  add(day, "total", "noise", licence);
  add(day, "total", "code", 0, num(types.runtime_error));

  const version = onlyKey(c.byExtVersion);
  for (const [reason, n] of Object.entries(errors)) {
    if (reason !== "user_canceled") add(day, "reason", `${version ?? "mixed"}|${reason}`, 0, num(n));
  }
  for (const [type, n] of Object.entries(types)) {
    if (!NON_DOWNLOADS.includes(type)) add(day, "type", type, num(n));
  }

  // The other splits count every event, so a licence check spoils them.
  if (licence > 0 || (day >= NOISE_START && !clean)) return;
  for (const [kind, field] of SPLITS) {
    for (const [key, n] of Object.entries(c[field] ?? {})) add(day, kind, key, num(n));
  }
  // Exact failure rates exist only for hours with one browser or version.
  const browser = onlyKey(c.byBrowser);
  if (browser) add(day, "browser_hours", browser, ok, fail);
  if (version) add(day, "version_hours", version, ok, fail);
}

/** Files that a removed install had tried. Old versions sent no true count. */
function removalBand(meta: Record<string, unknown> | undefined): string {
  const version = String(meta?.version ?? "").split(".").map(Number);
  const attempts = meta?.attempts;
  const saved = typeof meta?.downloads === "number" ? meta.downloads : 0;
  const counted = version[0] > 1 || version[1] > 8 || (version[1] === 8 && version[2] >= 7);
  if (!counted || typeof attempts !== "number") return "unknown";
  if (attempts <= 0) return "0";
  // "0" is nobody tried; the other bands count the saved files.
  if (saved < 10) return "1-9";
  return saved < 100 ? "10-99" : "100+";
}

function addSiteEvents(payload: Payload, add: Add): void {
  if (SMOKE_SESSIONS.includes(payload.sessionId ?? "")) return;
  for (const event of payload.events ?? []) {
    const ts = num(event.tsUtc) || num(payload.generatedAtUtc);
    const day = new Date(ts).toISOString().slice(0, 10);
    if (day < HISTORY_START) continue;
    if (event.action === "install_click") add(day, "install_click", String(event.placement ?? "other"), 1);
    if (event.action === "uninstall_view") add(day, "removed", removalBand(event.meta), 1);
  }
}

/** Sums the archive rows into [day, kind, key, ok, fail] rows. */
export function sumArchiveRows(rows: Array<{ kind: string; payload: string; created_at_utc?: number }>): Array<[string, string, string, number, number]> {
  const sums = new Map<string, [string, string, string, number, number]>();
  const add: Add = (day, kind, key, ok, fail = 0) => {
    if (ok === 0 && fail === 0) return;
    const id = `${day}\n${kind}\n${key}`;
    const row = sums.get(id) ?? [day, kind, key, 0, 0];
    row[3] += ok;
    row[4] += fail;
    sums.set(id, row);
  };
  for (const row of rows) {
    // A device clock can be in the future: no day is later than the arrival.
    const at = row.created_at_utc ?? 0;
    const arrived = at >= Date.parse(HISTORY_START) ? new Date(at).toISOString().slice(0, 10) : null;
    const clamped: Add = (day, ...rest) => add(arrived && day > arrived ? arrived : day, ...rest);
    let payload: Payload;
    try {
      payload = JSON.parse(row.payload) as Payload;
      if (row.kind === "extension-batch") {
        for (const bucket of payload.timeBuckets ?? []) addBucket(bucket, payload.nonDownloadsDropped === true, clamped);
      } else if (row.kind === "website-events") {
        addSiteEvents(payload, clamped);
      }
    } catch {
      continue; // A broken row adds nothing and does not block the others.
    }
  }
  return [...sums.values()];
}

/** Country and language groups under 5 move to `other` after three days. */
async function foldSmallGroups(db: D1Database, now: number): Promise<void> {
  const cutoff = new Date(now - 3 * 86_400_000).toISOString().slice(0, 10);
  const small = `kind IN ('country','language') AND key <> 'other' AND day < ?1 AND ok + fail < 5 AND people < 5`;
  await db.batch([
    db.prepare(
      `INSERT INTO daily (day, kind, key, ok, fail, people)
       SELECT day, kind, 'other', SUM(ok), SUM(fail), SUM(people) FROM daily WHERE ${small} GROUP BY day, kind
       ON CONFLICT (day, kind, key) DO UPDATE SET ok = ok + excluded.ok, fail = fail + excluded.fail, people = people + excluded.people`,
    ).bind(cutoff),
    db.prepare(`DELETE FROM daily WHERE ${small}`).bind(cutoff),
  ]);
}

export async function updateDailyHistory(db: D1Database, now: number = Date.now()): Promise<{ batches: number }> {
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  let batches = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { results } = await db
      .prepare(
        `SELECT batch_id, kind, payload, created_at_utc FROM event_archive
         WHERE batch_id NOT IN (SELECT batch_id FROM daily_seen) LIMIT ${PAGE}`,
      )
      .all<{ batch_id: string; kind: string; payload: string; created_at_utc: number }>();
    if (!results.length) break;
    // One transaction. The plain INSERT into daily_seen fails if a second run
    // took the same batch, and then nothing is added twice.
    await db.batch([
      db.prepare(`INSERT INTO daily_seen (batch_id) SELECT value FROM json_each(?1)`)
        .bind(JSON.stringify(results.map((row) => row.batch_id))),
      db.prepare(
        `INSERT INTO daily (day, kind, key, ok, fail)
         SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                json_extract(value, '$[3]'), json_extract(value, '$[4]')
         FROM json_each(?1) WHERE true
         ON CONFLICT (day, kind, key) DO UPDATE SET ok = ok + excluded.ok, fail = fail + excluded.fail`,
      ).bind(JSON.stringify(sumArchiveRows(results))),
    ]);
    batches += results.length;
    if (results.length < PAGE) break;
  }
  await foldSmallGroups(db, now);
  return { batches };
}
