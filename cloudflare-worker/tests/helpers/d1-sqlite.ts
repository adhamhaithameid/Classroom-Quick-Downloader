/** A D1 stand-in on Node's own SQLite, so the history SQL runs for real. */
import { DatabaseSync } from "node:sqlite";
import type { D1Database } from "@cloudflare/workers-types";

export function sqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const statement = (sql: string, args: Array<string | number> = []) => ({
    bind: (...next: Array<string | number>) => statement(sql, next),
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    run: async () => sqlite.prepare(sql).run(...args),
  });
  const db = {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Array<ReturnType<typeof statement>>) => {
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) await s.run();
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const archive = (batchId: string, kind: string, createdAt: number, payload: unknown) => {
    sqlite.exec(
      `CREATE TABLE IF NOT EXISTS event_archive (batch_id TEXT PRIMARY KEY, kind TEXT, created_at_utc INTEGER,
       event_count INTEGER, weighted_count INTEGER, payload TEXT, archived_at_utc INTEGER)`,
    );
    sqlite
      .prepare(`INSERT INTO event_archive VALUES (?, ?, ?, 0, 0, ?, ?)`)
      .run(batchId, kind, createdAt, typeof payload === "string" ? payload : JSON.stringify(payload), createdAt);
  };
  const rows = (sql: string) => sqlite.prepare(sql).all().map((row) => ({ ...row }));
  return { db: db as unknown as D1Database, archive, rows };
}
