// Golden-master test: replays ~16 weeks of a simulated athlete that were
// recorded against the original Python implementation
// (tools/make_reference_scenario.py) and requires identical results from the
// TypeScript port – every prescription, every Kalman update, every block decision.

import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { openDatabase } from "./db";
import scenario from "./fixtures/scenario.json";
import { ApiError, LocalApi } from "./router";

interface Op { op: string; today: string; now: string; args: any; ok?: any; error?: number; message?: string }

function request(o: Op): [string, string, unknown?] {
  const a = o.args;
  switch (o.op) {
    case "get_profile": return ["GET", "/api/profile"];
    case "put_profile": return ["PUT", "/api/profile", a.body];
    case "put_readiness": return ["PUT", `/api/readiness/${a.day}`, a.body];
    case "put_body": return ["PUT", `/api/body/${a.day}`, { weight_kg: a.weight_kg, waist_cm: a.waist_cm }];
    case "today": return ["GET", "/api/today"];
    case "create_workout": return ["POST", "/api/workouts", { type: a.type }];
    case "put_set": return ["PUT", `/api/workouts/${a.wid}/sets/${a.set_id}`, a.body];
    case "delete_set": return ["DELETE", `/api/workouts/${a.wid}/sets/${a.set_id}`];
    case "finish": return ["POST", `/api/workouts/${a.wid}/finish`, { session_rpe: a.session_rpe, duration_min: a.duration_min, notes: a.notes }];
    case "abandon": return ["POST", `/api/workouts/${a.wid}/abandon`];
    case "progress": return ["GET", "/api/progress"];
    case "list_workouts": return ["GET", `/api/workouts?limit=${a.limit}`];
    case "get_workout": return ["GET", `/api/workouts/${a.wid}`];
  }
  throw new Error("unknown op " + o.op);
}

/** Fields added after the reference was recorded (the programme choice). They may
 *  appear in the port's output without appearing in the reference; every field the
 *  reference has must still match exactly. */
const ADDED_KEYS = new Set(["program", "program_start"]);

/** Structural equality with a tiny relative tolerance for floats. Returns a path on mismatch. */
function diff(a: any, b: any, path = "$"): string | null {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) ? null : `${path}: ${a} !== ${b}`;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return a === b ? null : `${path}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  const ka = Object.keys(a).filter((k) => k in b || !ADDED_KEYS.has(k)).sort(), kb = Object.keys(b).sort();
  if (ka.join() !== kb.join()) return `${path}: keys [${ka}] !== [${kb}]`;
  for (const k of ka) {
    const d = diff(a[k], b[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

describe("golden scenario (Python reference)", () => {
  it(`replays ${(scenario as any).ops.length} recorded operations identically`, async () => {
    const SQL = await initSqlJs();
    const ops = (scenario as { ops: Op[] }).ops;
    let cur = ops[0];
    const ids: string[] = [];
    const db = openDatabase(SQL, null, "2026-01-05T12:00:00+00:00");
    const api = new LocalApi(db, {
      now: () => new Date(cur.now),
      today: () => cur.today,
      newId: () => ids.shift() ?? "unexpected-id",
    });
    for (const [i, o] of ops.entries()) {
      cur = o;
      if (o.op === "create_workout" && o.ok) ids.push(o.ok.id);
      const [method, url, body] = request(o);
      let got: unknown, err: ApiError | null = null;
      try {
        [got] = api.handle(method, url, body);
      } catch (e) {
        err = e as ApiError;
      }
      const where = `op #${i} ${o.op} ${o.today}`;
      if (o.error !== undefined) {
        expect(err, where).not.toBeNull();
        expect([err!.status, err!.message], where).toEqual([o.error, o.message]);
        continue;
      }
      expect(err?.message ?? null, where).toBeNull();
      if (o.ok === null) continue; // Python returned None (delete/abandon); the API returns {ok: true}
      const d = diff(got, o.ok);
      if (d) throw new Error(`${where}: ${d}`);
    }
  });
});
