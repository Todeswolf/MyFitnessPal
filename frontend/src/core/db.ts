// Thin wrapper around sql.js (SQLite compiled to WebAssembly). The whole
// database lives in memory and is persisted as one file in IndexedDB
// (see storage.ts). Same schema as the former server, so exports and the
// analysis scripts keep working.

import type { Database, SqlJsStatic, SqlValue } from "sql.js";
import m001 from "./migrations/001_init.sql?raw";
import m002 from "./migrations/002_local.sql?raw";
import m003 from "./migrations/003_program.sql?raw";

export const MIGRATIONS: [number, string][] = [[1, m001], [2, m002], [3, m003]];
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1][0];
export const LOCAL_USER = 1;

export type Row = Record<string, any>;
type Params = SqlValue[];

export class DB {
  constructor(public readonly raw: Database) {
    this.pragmas();
  }

  private pragmas() {
    this.raw.run("PRAGMA foreign_keys = ON");
  }

  all<T = Row>(sql: string, params: Params = []): T[] {
    const st = this.raw.prepare(sql);
    try {
      st.bind(params);
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      return out;
    } finally {
      st.free();
    }
  }

  get<T = Row>(sql: string, params: Params = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  /** First column of the first row. */
  scalar(sql: string, params: Params = []): any {
    const st = this.raw.prepare(sql);
    try {
      st.bind(params);
      return st.step() ? st.get()[0] : undefined;
    } finally {
      st.free();
    }
  }

  run(sql: string, params: Params = []): number {
    this.raw.run(sql, params);
    return this.raw.getRowsModified();
  }

  /** All-or-nothing: either every write in `fn` is kept, or none. */
  tx<T>(fn: () => T): T {
    this.raw.run("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.raw.run("COMMIT");
      return out;
    } catch (e) {
      this.raw.run("ROLLBACK");
      throw e;
    }
  }

  /** Serialised database file (a normal .sqlite file). */
  export(): Uint8Array {
    const bytes = this.raw.export();
    this.pragmas(); // sql.js re-opens the database during export(), which resets pragmas
    return bytes;
  }

  close() {
    this.raw.close();
  }
}

export function splitSql(sql: string): string[] {
  const lines = sql.split("\n").filter((l) => !l.trim().startsWith("--"));
  return lines.join("\n").split(";").map((s) => s.trim()).filter(Boolean);
}

/** Apply pending migrations, each one atomically. Returns the new version. */
export function migrate(db: DB): number {
  let current = Number(db.scalar("PRAGMA user_version"));
  if (current > SCHEMA_VERSION) {
    throw new Error("Diese Datenbank stammt aus einer neueren App-Version.");
  }
  for (const [version, sql] of MIGRATIONS) {
    if (version <= current) continue;
    db.tx(() => {
      for (const stmt of splitSql(sql)) db.run(stmt);
      db.run(`PRAGMA user_version = ${version}`);
    });
    current = version;
  }
  return current;
}

/** Open (or create) a database, migrate it and make sure the local user exists. */
export function openDatabase(SQL: SqlJsStatic, bytes?: Uint8Array | null, nowIso = new Date().toISOString()): DB {
  const db = new DB(new SQL.Database(bytes ?? undefined));
  try {
    const ok = db.scalar("PRAGMA quick_check");
    if (ok !== "ok") throw new Error("Datenbank ist beschädigt: " + ok);
    migrate(db);
    const users = db.all<{ id: number }>("SELECT id FROM users ORDER BY id");
    if (users.length === 0) {
      db.run("INSERT INTO users (id, username, pw_hash, created_at) VALUES (?, 'local', '', ?)", [LOCAL_USER, nowIso]);
    } else if (users.length > 1 || users[0].id !== LOCAL_USER) {
      throw new Error("Unerwartete Benutzerdaten in der Datenbank.");
    }
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
