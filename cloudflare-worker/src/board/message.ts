/**
 * `POST /daily`: the one daily message of the extension. The names and limits
 * come from the contract of the extension. The message is not stored, no address
 * is stored: it only adds to sums of the day.
 */
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import {
  BROWSERS, DAILY_MAX_BYTES, DAILY_MAX_MESSAGES, DAILY_MAX_REASONS, FLAGS, FORMS, GROUPS, KINDS, NUMBERS, OFF, PAGES, PAST, REASONS, USED,
} from "../../../extension/src/privacy/daily-contract";
import { DAILY_SCHEMA } from "./history";

const DAY_MS = 86_400_000;
/** Messages from one address in a minute. A school shares one address. */
const PER_ADDRESS = 60;

export interface DailyEnv {
  SITE_CACHE_DB?: unknown;
  /** Rate limit binding of Cloudflare. The address is only its key: nothing keeps it. */
  DAILY_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> };
}

type Row = Record<string, number>;
/** What one message adds: today, the last day of use, and the splits. */
export interface Daily {
  isNo: boolean;
  version: string;
  browser: string;
  form: string;
  lang: string;
  today: Row;
  last?: { ago: number; version: string; row: Row };
  why: Row;
  past: Row;
}

const column = (name: string): string => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const VERSION = /^\d{1,4}(?:\.\d{1,5}){1,3}$/;

/** Fields about today. All others are about the last day of use. */
const TODAY = ["first", "newWeek", "newMonth", "back", "noAccess"] as const;
const AGE = ["age_0", "age_week", "age_month", "age_old"];
const OFTEN = ["often_1", "often_3", "often_7"];
const FIRST_FILE = ["first_day0", "first_week", "first_later"];
const OFF_COLUMN: Record<string, string> = { folder: "on_folder", template: "on_template" };
const GROUP_COLUMNS: Record<keyof typeof GROUPS, string[]> = {
  wait: ["wait_fast", "wait_mid", "wait_slow"],
  scan: ["scan_full", "scan_part", "scan_stopped", "scan_failed"],
  scanTime: ["scan_t10", "scan_t30", "scan_t90", "scan_tmore"],
  scanSize: ["scan_s20", "scan_s100", "scan_s500", "scan_smore"],
};
const COUNT_COLUMNS: Partial<Record<keyof typeof NUMBERS, string>> = {
  ok: "files_ok", fail: "files_fail", cancel: "files_cancel", retried: "files_retried", less: "scan_less",
};

const range = (count: number): number[] => Array.from({ length: count }, (_, at) => at);

export const DAILY_COLUMNS: readonly string[] = [
  "active", ...FLAGS.map(column), ...AGE, ...OFTEN, ...FIRST_FILE,
  ...Object.values(COUNT_COLUMNS), "people_fail", ...Object.values(GROUP_COLUMNS).flat(),
  ...KINDS.map((kind) => `kind_${kind}`), ...USED.map((name) => `f_${name}`),
  ...OFF.map((name) => OFF_COLUMN[name] ?? `off_${name}`), "page_teacher", "page_student",
];
const PAST_COLUMNS: readonly string[] = [
  "people",
  ...range(PAST.saved[1] + 1).map((group) => `saved_${group}`),
  ...range(PAST.age[1] + 1).map((group) => `age_${group}`),
  ...range(PAST.level[1] + 1).map((level) => `level_${level}`),
  ...KINDS.flatMap((kind) => range(PAST.saved[1] + 1).map((group) => `${kind}_${group}`)),
];
const why = (reason: string): string => `r_${reason.toLowerCase()}`;

const sums = (names: readonly string[]): string => names.map((name) => `${name} INTEGER NOT NULL DEFAULT 0`).join(", ");
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS use_daily (day TEXT, version TEXT, browser TEXT, form TEXT, ${sums(DAILY_COLUMNS)},
     PRIMARY KEY (day, version, browser, form)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS use_why (day TEXT, version TEXT, ${sums(REASONS.map(why))}, PRIMARY KEY (day, version)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS use_past (day TEXT PRIMARY KEY, ${sums(PAST_COLUMNS)}) WITHOUT ROWID`,
  DAILY_SCHEMA,
];

/** Bad shape: a 400. */
class Refused extends Error {}
const object = (value: unknown): Record<string, unknown> => {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Refused();
  return value as Record<string, unknown>;
};
/** A whole number inside its limits. Text is refused. */
const count = (value: unknown, [low, high]: readonly number[]): number => {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Refused();
  return Math.min(high, Math.max(low, Math.floor(value)));
};
const names = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Refused();
  return value.filter((name): name is string => typeof name === "string");
};
const known = (value: unknown, list: readonly string[]): string => (typeof value === "string" && list.includes(value) ? value : "other");

type Data = Record<string, unknown>;

/** The lists: files by wait, scans by result, time and size. */
function addGroups(data: Data, last: Row): void {
  for (const [name, columns] of Object.entries(GROUP_COLUMNS)) {
    const list = data[name];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new Refused();
    columns.forEach((target, at) => {
      const value = count(list[at] ?? 0, [0, NUMBERS.ok[1]]);
      if (value) last[target] = value;
    });
  }
}

function reasonsOf(value: unknown): Row {
  const reasons: Row = {};
  for (const [name, times] of Object.entries(object(value)).slice(0, DAILY_MAX_REASONS)) {
    const target = why(known(name, REASONS));
    reasons[target] = (reasons[target] ?? 0) + count(times, NUMBERS.fail);
  }
  return reasons;
}

/** What this browser did before its first message. */
function pastOf(value: unknown): Row {
  if (value === undefined) return {};
  const old = object(value);
  const past: Row = {};
  past.people = 1;
  past[`saved_${count(old.saved, PAST.saved)}`] = 1;
  past[`level_${count(old.level, PAST.level)}`] = 1;
  if (old.age !== undefined) past[`age_${count(old.age, PAST.age)}`] = 1;
  for (const [name, files] of Object.entries(object(old.kind))) {
    if ((KINDS as readonly string[]).includes(name)) past[`${name}_${count(files, PAST.saved)}`] = 1;
  }
  return past;
}

/** The facts of the day of the message itself. */
function todayOf(data: Data): Row {
  const today: Row = { active: 1 };
  for (const name of TODAY) if (count(data[name], [0, 1])) today[column(name)] = 1;
  if (data.age !== undefined) today[AGE[count(data.age, NUMBERS.age)]] = 1;
  if (data.often !== undefined) today[OFTEN[count(data.often, NUMBERS.often) - 1]] = 1;
  for (const name of names(data.off)) if ((OFF as readonly string[]).includes(name)) today[OFF_COLUMN[name] ?? `off_${name}`] = 1;
  return today;
}

/** The message as the sums that it adds, or null when it is not a message. */
export function parseDaily(text: string): Daily | null {
  try {
    const data = object(JSON.parse(text));
    const empty = { version: "", browser: "", form: "", lang: "", today: {}, why: {}, past: {} };
    if ("no" in data) return data.no === 1 && Object.keys(data).length === 1 ? { ...empty, isNo: true } : null;
    const { v, vLast } = data;
    if (typeof v !== "string" || !VERSION.test(v)) return null;

    const today = todayOf(data);
    const last: Row = {};
    for (const name of FLAGS) {
      if (!(TODAY as readonly string[]).includes(name) && count(data[name], [0, 1])) last[column(name)] = 1;
    }
    if (data.firstFile !== undefined) last[FIRST_FILE[count(data.firstFile, NUMBERS.firstFile)]] = 1;
    for (const [name, target] of Object.entries(COUNT_COLUMNS)) {
      const value = count(data[name], NUMBERS[name as keyof typeof NUMBERS]);
      if (value) last[target] = value;
    }
    if (last.files_fail) last.people_fail = 1;
    addGroups(data, last);
    for (const [name, value] of Object.entries(object(data.kind))) {
      const target = `kind_${known(name, KINDS)}`;
      last[target] = (last[target] ?? 0) + count(value, NUMBERS.ok);
    }
    for (const name of names(data.used)) if ((USED as readonly string[]).includes(name)) last[`f_${name}`] = 1;
    if (data.page !== undefined) last[known(data.page, PAGES) === "t" ? "page_teacher" : "page_student"] = 1;

    const lang = data.lang;
    return {
      isNo: false,
      version: v,
      browser: known(data.b, BROWSERS),
      form: known(data.form, FORMS),
      lang: typeof lang === "string" && /^[a-z]{2,3}$/.test(lang) ? lang : "other",
      today,
      ...(data.ago !== undefined && {
        last: { ago: count(data.ago, NUMBERS.ago), version: typeof vLast === "string" && VERSION.test(vLast) ? vLast : v, row: last },
      }),
      why: reasonsOf(data.why),
      past: pastOf(data.past),
    };
  } catch {
    return null;
  }
}

/** Add a row of counts. Only names of this file reach the SQL text. */
function upsert(db: D1Database, table: string, key: Record<string, string>, row: Row): D1PreparedStatement {
  const columns = [...Object.keys(key), ...Object.keys(row)];
  return db
    .prepare(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, at) => `?${at + 1}`).join(", ")})
       ON CONFLICT (${Object.keys(key).join(", ")}) DO UPDATE SET ${Object.keys(row).map((name) => `${name} = ${name} + excluded.${name}`).join(", ")}`,
    )
    .bind(...Object.values(key), ...Object.values(row));
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** At most five rows: today, the last day, reasons or the past, country, language. */
export function statements(db: D1Database, daily: Daily, country: string, now: number): D1PreparedStatement[] {
  const day = dayOf(now);
  const split = (kind: string, key: string, ok = 0, fail = 0): D1PreparedStatement =>
    upsert(db, "daily", { day, kind, key }, { ok, fail, people: 1 });
  if (daily.isNo) return [split("said_no", "no")];
  const { browser, form, last } = daily;
  const list = [upsert(db, "use_daily", { day, version: daily.version, browser, form }, daily.today)];
  if (last && Object.keys(last.row).length > 0) {
    const lastDay = dayOf(now - last.ago * DAY_MS);
    list.push(upsert(db, "use_daily", { day: lastDay, version: last.version, browser, form }, last.row));
    if (Object.keys(daily.why).length > 0) list.push(upsert(db, "use_why", { day: lastDay, version: last.version }, daily.why));
  }
  // The extension never sends the past beside a day of sums, so the limit of rows holds.
  if (daily.past.people && !last) list.push(upsert(db, "use_past", { day }, daily.past));
  list.push(split("country", country, last?.row.files_ok, last?.row.files_fail));
  list.push(split("language", daily.lang, last?.row.files_ok, last?.row.files_fail));
  return list;
}

const schemaReady = new WeakMap<D1Database, Promise<unknown>>();
function ensureSchema(db: D1Database): Promise<unknown> {
  let ready = schemaReady.get(db);
  if (!ready) {
    ready = db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error: unknown) => {
      schemaReady.delete(db);
      throw error;
    });
    schemaReady.set(db, ready);
  }
  return ready;
}

/** One more message than the day takes: answer no. Counted from the sums, so it costs no write. */
async function isFull(db: D1Database, day: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(active), 0) FROM use_daily WHERE day = ?1)
            + (SELECT COALESCE(SUM(people), 0) FROM daily WHERE day = ?1 AND kind = 'said_no') AS n`,
    )
    .bind(day)
    .first<{ n: number }>();
  return (row?.n ?? 0) >= DAILY_MAX_MESSAGES;
}

const recent = new Map<string, { minute: number; n: number }>();
/** Without the binding (tests, local runs): the memory of this worker instance. */
function isOverLimit(address: string, now: number): boolean {
  const minute = Math.floor(now / 60_000);
  const seen = recent.get(address);
  if (recent.size > 5000) recent.clear();
  const n = seen?.minute === minute ? seen.n + 1 : 1;
  recent.set(address, { minute, n });
  return n > PER_ADDRESS;
}

const answer = (status: number): Response => new Response(null, { status });

export async function handleDaily(request: Request, env: DailyEnv, now: number = Date.now()): Promise<Response> {
  const db = env.SITE_CACHE_DB as D1Database | undefined;
  if (!db) return answer(503);
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const allowed = env.DAILY_LIMIT ? (await env.DAILY_LIMIT.limit({ key: address })).success : !isOverLimit(address, now);
  if (!allowed) return answer(429);
  if (Number(request.headers.get("content-length")) > DAILY_MAX_BYTES) return answer(413);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > DAILY_MAX_BYTES) return answer(413);
  const daily = parseDaily(text);
  if (!daily) return answer(400);
  await ensureSchema(db);
  if (await isFull(db, dayOf(now))) return answer(429);
  const code = (request as { cf?: { country?: unknown } }).cf?.country;
  const country = typeof code === "string" && /^[A-Z]{2}$/.test(code) ? code.toLowerCase() : "other";
  await db.batch(statements(db, daily, country, now));
  return answer(204);
}
