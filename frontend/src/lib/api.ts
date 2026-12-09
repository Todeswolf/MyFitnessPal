// The app talks to its "API" exactly like before – api("PUT", "/api/...") –
// but the requests are now answered locally by core/router.ts on a SQLite
// database inside the browser. No server, no network, works fully offline.

import initSqlJs, { type SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import { localToday } from "../core/dates";
import { openDatabase, type DB } from "../core/db";
import { csvZip } from "../core/exporter";
import { ApiError, LocalApi } from "../core/router";
import { acquireSingleTabLock, kvGet, kvSet, requestPersistence } from "../core/storage";

export { ApiError };

export class BootError extends Error {
  constructor(public kind: "other-tab" | "storage" | "database", message: string) {
    super(message);
  }
}

interface Local { SQL: SqlJsStatic; db: DB; api: LocalApi }

let booting: Promise<Local> | null = null;

async function boot(): Promise<Local> {
  if (!(await acquireSingleTabLock())) {
    throw new BootError("other-tab", "MyFintessPal ist bereits in einem anderen Tab oder Fenster geöffnet.");
  }
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  let bytes: Uint8Array | undefined;
  try {
    bytes = await kvGet<Uint8Array>("db");
  } catch (e) {
    throw new BootError("storage", "Der Browser-Speicher ist nicht verfügbar (privater Modus?). " + String(e));
  }
  let db: DB;
  try {
    db = openDatabase(SQL, bytes);
  } catch (e) {
    throw new BootError("database", (e as Error).message);
  }
  await kvSet({ db: db.export() }); // first start or schema migration
  void requestPersistence();
  const api = new LocalApi(db, { now: () => new Date(), today: () => localToday(), newId: () => crypto.randomUUID() });
  return { SQL, db, api };
}

export function ready(): Promise<Local> {
  return (booting ??= boot());
}

// Saves are serialised; each one writes the complete database file.
let saving: Promise<void> = Promise.resolve();
let frozen = false; // set after import/delete: the page reloads, nothing may be written any more

function persist(db: DB): Promise<void> {
  if (frozen) return saving;
  saving = saving.then(() => kvSet({ db: db.export() })).then(
    () => { window.dispatchEvent(new CustomEvent("mfp:saved")); },
    (e) => {
      console.error("save failed", e);
      window.dispatchEvent(new CustomEvent("mfp:save-error", { detail: String(e) }));
    },
  );
  return saving;
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const l = await ready();
  const [out, wrote] = l.api.handle(method, url, body);
  if (wrote) await persist(l.db);
  return out as T;
}

/** Fire-and-forget write (used while training); errors are shown as a toast. */
export function enqueue(method: string, url: string, body?: unknown): Promise<void> {
  return api(method, url, body).then(
    () => undefined,
    (e) => { window.dispatchEvent(new CustomEvent("mfp:toast", { detail: `Nicht gespeichert: ${(e as Error).message}` })); },
  );
}

// ------------------------------------------------------- backup & export
const stamp = () => localToday();

export interface FileOut { name: string; type: string; bytes: Uint8Array }

export async function backupFile(): Promise<FileOut> {
  const { db } = await ready();
  return { name: `myfintesspal-${stamp()}.sqlite`, type: "application/vnd.sqlite3", bytes: db.export() };
}

export async function csvFile(): Promise<FileOut> {
  const { db } = await ready();
  return { name: `myfintesspal-csv-${stamp()}.zip`, type: "application/zip", bytes: csvZip(db) };
}

export async function markBackedUp(): Promise<void> {
  await kvSet({ lastBackup: new Date().toISOString() });
}

export async function lastBackup(): Promise<string | null> {
  return (await kvGet<string>("lastBackup")) ?? null;
}

export async function finishedWorkouts(): Promise<number> {
  const { db } = await ready();
  return Number(db.scalar("SELECT COUNT(*) FROM workouts WHERE status='done'"));
}

/** Replace all data with a backup file. The current database is kept as
 *  "db.beforeImport" in case the wrong file was chosen. */
export async function importBackup(file: Blob): Promise<void> {
  const { SQL, db } = await ready();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 100 || new TextDecoder().decode(bytes.slice(0, 15)) !== "SQLite format 3") {
    throw new Error("Das ist keine MyFintessPal-Backup-Datei (.sqlite).");
  }
  const incoming = openDatabase(SQL, bytes); // validates and migrates
  try {
    if (!incoming.scalar("SELECT COUNT(*) FROM sqlite_master WHERE name='workouts'")) throw new Error("Backup enthält keine Trainingsdaten.");
    await saving;
    frozen = true;
    await kvSet({ db: incoming.export(), "db.beforeImport": db.export() });
  } finally {
    incoming.close();
  }
}

export async function deleteAllData(): Promise<void> {
  const { db } = await ready();
  await saving;
  frozen = true;
  await kvSet({ db: null, "db.beforeDelete": db.export(), lastBackup: null });
}

// --------------------------------------------------------- small helpers
export function cacheGet<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem("mfp.cache." + key) || "null"); } catch { return null; }
}
export function cacheSet(key: string, v: unknown) {
  try { localStorage.setItem("mfp.cache." + key, JSON.stringify(v)); } catch { /* quota: cache is optional */ }
}
export function cacheClear() {
  Object.keys(localStorage).filter((k) => k.startsWith("mfp.")).forEach((k) => localStorage.removeItem(k));
}

/** Hand a file to the user: the share sheet on phones (→ Drive, mail, …), a download elsewhere. */
export async function deliver(f: FileOut, preferShare: boolean): Promise<boolean> {
  const file = new File([f.bytes as BlobPart], f.name, { type: f.type });
  if (preferShare && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: f.name });
      return true;
    } catch (e) {
      if ((e as Error).name === "AbortError") return false;
      // fall back to a normal download
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
