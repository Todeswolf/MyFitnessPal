// Integration tests of the local "API" (router + services + SQLite).
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DB, MIGRATIONS, openDatabase, SCHEMA_VERSION, splitSql } from "./db";
import { crc32, csvZip, tableCsv } from "./exporter";
import { ApiError, LocalApi } from "./router";

let SQL: SqlJsStatic;
let api: LocalApi;
let db: DB;
let today = "2026-03-02";
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

beforeAll(async () => { SQL = await initSqlJs(); });
beforeEach(() => {
  db = openDatabase(SQL);
  api = new LocalApi(db, { now: () => new Date(`${today}T10:00:00Z`), today: () => today, newId: uuid });
});

const call = (m: string, u: string, b?: unknown) => api.handle(m, u, b)[0] as any;
const status = (m: string, u: string, b?: unknown) => {
  try { api.handle(m, u, b); return 200; } catch (e) { return (e as ApiError).status; }
};
const ready = { sleep_quality: 4, energy: 4, soreness: 2, stress: 2 };

describe("validation", () => {
  it("rejects out-of-range and unknown fields", () => {
    expect(status("PUT", `/api/readiness/${today}`, { ...ready, energy: 9 })).toBe(422);
    expect(status("PUT", `/api/readiness/${today}`, { ...ready, user_id: 2 })).toBe(422);
    expect(status("PUT", `/api/body/${today}`, { weight_kg: 5000 })).toBe(422);
    expect(status("PUT", `/api/body/${today}`, {})).toBe(422);
    expect(status("PUT", "/api/profile", { schedule: { 0: "party" } })).toBe(422);
  });

  it("rejects dates that are invalid or far away", () => {
    expect(status("PUT", "/api/body/2026-02-30", { weight_kg: 90 })).toBe(422);
    expect(status("PUT", "/api/body/2030-01-01", { weight_kg: 90 })).toBe(422);
    expect(status("PUT", "/api/body/2026-03-03", { weight_kg: 90 })).toBe(200); // tomorrow (time zones) is ok
  });

  it("unknown paths are 404", () => {
    expect(status("GET", "/api/nope")).toBe(404);
  });
});

describe("workouts", () => {
  it("only one open workout at a time (409 names it)", () => {
    const w = call("POST", "/api/workouts", { type: "hiit" });
    try {
      api.handle("POST", "/api/workouts", { type: "zone2" });
      expect.unreachable();
    } catch (e) {
      expect((e as ApiError).status).toBe(409);
      expect((e as ApiError).data.workout_id).toBe(w.id);
    }
  });

  it("set PUTs are idempotent and bound to their workout", () => {
    const w = call("POST", "/api/workouts", { type: "gym_a" });
    const sid = uuid();
    const set = { block_key: "a_squat", exercise_id: "back_squat", set_index: 0, set_type: "work", load_kg: 80, reps: 8, rir: 2 };
    call("PUT", `/api/workouts/${w.id}/sets/${sid}`, set);
    call("PUT", `/api/workouts/${w.id}/sets/${sid}`, { ...set, reps: 9 });
    const got = call("GET", `/api/workouts/${w.id}`);
    expect(got.sets).toHaveLength(1);
    expect(got.sets[0].reps).toBe(9);
    expect(status("PUT", `/api/workouts/${w.id}/sets/not-a-uuid`, set)).toBe(422);
    expect(status("PUT", `/api/workouts/${w.id}/sets/${uuid()}`, { ...set, exercise_id: "pushup" })).toBe(422);
    call("POST", `/api/workouts/${w.id}/finish`, { session_rpe: 7, duration_min: 50 });
    const w2 = call("POST", "/api/workouts", { type: "gym_b" });
    expect(status("PUT", `/api/workouts/${w2.id}/sets/${sid}`, { ...set, block_key: "b_hinge", exercise_id: "deadlift" })).toBe(409);
    expect(status("PUT", `/api/workouts/${w.id}/sets/${uuid()}`, set)).toBe(409); // finished
  });

  it("finishing updates the model (first e1RM)", () => {
    const w = call("POST", "/api/workouts", { type: "gym_a" });
    call("PUT", `/api/workouts/${w.id}/sets/${uuid()}`, { block_key: "a_squat", exercise_id: "back_squat", set_index: 0, set_type: "work", load_kg: 80, reps: 8, rir: 3 });
    const r = call("POST", `/api/workouts/${w.id}/finish`, { session_rpe: 7, duration_min: 50 });
    expect(r.changes[0]).toMatchObject({ key: "e1rm:back_squat", after: 109.3, before: null });
    const next = call("POST", "/api/workouts", { type: "gym_a" });
    expect(next.prescription.blocks[0].calibrate).toBe(false);
  });

  it("a failed request changes nothing (transaction rollback)", () => {
    const before = db.export().length;
    expect(status("PUT", "/api/profile", { slot_choices: { a_squat: "bench_press" } })).toBe(422);
    expect(call("GET", "/api/profile").slot_choices.a_squat).toBe("back_squat");
    expect(db.export().length).toBe(before);
  });
});

describe("programme Rekomposition", () => {
  const rekomp = () => {
    call("PUT", `/api/body/${today}`, { weight_kg: 90 });
    const cat = call("GET", "/api/catalog");
    return call("PUT", "/api/profile", { program: "rekomp", schedule: cat.programs.rekomp.schedule });
  };
  const logAll = (w: any) => {
    for (const b of w.prescription.blocks) {
      b.sets.forEach((st: any, si: number) => {
        const body: Record<string, unknown> = { block_key: b.key, exercise_id: b.exercise_id, set_index: si, set_type: st.type };
        if (b.kind === "loaded") Object.assign(body, { load_kg: st.load ?? 20, reps: 10, rir: 2 });
        else if (b.kind === "bodyweight") Object.assign(body, { reps: 12, rir: 2 });
        else if (b.kind === "hold") Object.assign(body, { seconds: 30 });
        call("PUT", `/api/workouts/${w.id}/sets/${uuid()}`, body);
      });
    }
  };

  it("switching records the start date and seeds the plan's start weights", () => {
    const p = rekomp();
    expect([p.program, p.program_start]).toEqual(["rekomp", today]);
    expect(p.schedule).toEqual({ 0: "gym", 1: "rest", 2: "home_strength", 3: "gym", 4: "rest", 5: "home_strength", 6: "rest" });
    expect(db.get("SELECT source FROM state_history WHERE key='e1rm:lat_pulldown'")?.source).toBe("seed");
    // Saving the profile again (same programme) keeps the start date.
    today = "2026-03-09";
    expect(call("PUT", "/api/profile", { program: "rekomp" }).program_start).toBe("2026-03-02");
    today = "2026-03-02";
  });

  it("gym A follows the plan: 7 exercises, start weights, warm-up only before the first", () => {
    rekomp();
    expect(call("GET", "/api/today").suggestion).toBe("gym_a");
    const w = call("POST", "/api/workouts", { type: "gym_a" });
    const p = w.prescription;
    expect(p.title).toBe("Gym A – Beine, Brust, Rücken");
    expect(p.blocks.map((b: any) => b.exercise_id)).toEqual(
      ["leg_press", "db_bench_press", "lat_pulldown", "db_romanian_deadlift", "machine_shoulder_press", "triceps_pushdown", "plank"]);
    const pull = p.blocks[2];
    expect([pull.rep_min, pull.rep_max, pull.rest_s, pull.target_rir]).toEqual([8, 12, 120, 3]);
    expect(pull.sets.every((x: any) => x.type === "work" && x.load === 25)).toBe(true);
    expect(p.blocks[0].calibrate).toBe(true);
    expect(p.blocks.filter((b: any) => b.sets.some((x: any) => x.type === "warmup")).length).toBeLessThanOrEqual(1);
    expect(p.notes.some((x: string) => x.startsWith("Phase 1 (Woche 1 von 4)"))).toBe(true);
  });

  it("gym B uses its own exercises and the seeded weights", () => {
    rekomp();
    const p = call("POST", "/api/workouts", { type: "gym_b" }).prescription;
    expect(p.blocks.map((b: any) => b.key)).toEqual(["rb_squat", "rb_row", "rb_incline", "rb_legcurl", "rb_facepull", "rb_curl", "rb_core"]);
    expect(p.blocks[0].exercise_id).toBe("hack_squat");
    expect([25, 30]).toContain(p.blocks[1].sets[0].load); // 27.5 kg on a 5 kg stack
    expect(p.blocks[2].sets[0].load).toBe(14);  // 13 kg per hand rounded to 2 kg dumbbell steps
    expect(p.blocks[5].sets[0].load).toBe(20);
    expect(p.blocks[6]).toMatchObject({ kind: "bodyweight", family: "rk_deadbug", exercise_id: "deadbug" });
  });

  it("home is a 3-round circuit of the six plan exercises", () => {
    rekomp();
    const p = call("POST", "/api/workouts", { type: "home_strength" }).prescription;
    expect(p.blocks.map((b: any) => b.exercise_id)).toEqual(
      ["squat_bw", "pushup_incline_chair", "glute_bridge", "reverse_lunge", "door_towel_row", "deadbug_legs"]);
    expect(p.blocks.every((b: any) => b.superset === "Z" && b.sets.length === 3 && b.rest_s === 120)).toBe(true);
    expect(p.notes.some((x: string) => x.startsWith("Zirkel"))).toBe(true);
  });

  it("finishing learns per exercise; progress and block closing work", () => {
    rekomp();
    for (const t of ["gym_a", "gym_b", "home_strength"]) {
      const w = call("POST", "/api/workouts", { type: t });
      logAll(w);
      const r = call("POST", `/api/workouts/${w.id}/finish`, { session_rpe: 7, duration_min: 55 });
      expect(r.changes.length).toBeGreaterThan(3);
    }
    const pr = call("GET", "/api/progress");
    expect(pr.strength["bwcap:rk_push"].label).toContain("Liegestütz");
    expect(pr.strength["e1rm:triceps_pushdown"].points.length).toBe(1);
    // Five weeks later the block is evaluated with the plan's exercises.
    today = "2026-04-06";
    expect(() => call("GET", "/api/today")).not.toThrow();
    today = "2026-03-02";
  });

  it("the benchmark week keeps training: normal sessions are not halved", () => {
    rekomp();
    call("GET", "/api/today");
    db.run("UPDATE mesocycles SET status='benchmark', benchmark_start=?", [today]);
    const p = call("POST", "/api/workouts", { type: "home_strength" }).prescription;
    expect(p.deload).toBe(false);
    expect(p.blocks[0].sets.length).toBe(3);
  });

  it("phase 2 (from programme week 5) lowers the reps in reserve", () => {
    rekomp();
    today = "2026-04-07";
    const p = call("POST", "/api/workouts", { type: "gym_a" }).prescription;
    expect(p.notes.some((x: string) => x.startsWith("Phase 2"))).toBe(true);
    today = "2026-03-02";
  });
});

describe("database file", () => {
  it("imports an export of the former server (schema v1 with login tables)", () => {
    const old = new DB(new SQL.Database());
    for (const s of splitSql(MIGRATIONS[0][1])) old.run(s);
    old.run("PRAGMA user_version = 1");
    old.run("INSERT INTO users (id, username, pw_hash, created_at) VALUES (1, 'david', '', '2026-01-01T00:00:00+00:00')");
    old.run("INSERT INTO body_metrics (user_id, date, weight_kg, created_at) VALUES (1, '2026-01-02', 91.5, 'x')");
    const bytes = old.export();
    const imported = openDatabase(SQL, bytes);
    expect(imported.scalar("PRAGMA user_version")).toBe(SCHEMA_VERSION);
    expect(imported.scalar("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('auth_sessions','audit_log')")).toBe(0);
    expect(imported.scalar("SELECT weight_kg FROM body_metrics")).toBe(91.5);
  });

  it("refuses garbage and files from a newer app version", () => {
    expect(() => openDatabase(SQL, new TextEncoder().encode("hello world, not sqlite at all".repeat(10)))).toThrow();
    const newer = new SQL.Database();
    newer.run("PRAGMA user_version = 99");
    expect(() => openDatabase(SQL, newer.export())).toThrow(/neueren App-Version/);
  });

  it("CSV export quotes properly and the ZIP has valid structure", () => {
    call("PUT", "/api/profile", { onboarded: true });
    const w = call("POST", "/api/workouts", { type: "zone2" });
    call("POST", `/api/workouts/${w.id}/finish`, { session_rpe: 3, duration_min: 30, notes: 'gut, "locker"\nmit Kind' });
    const csv = tableCsv(db, "workouts");
    expect(csv).toContain('"gut, ""locker""\nmit Kind"');
    const z = csvZip(db);
    expect(new DataView(z.buffer).getUint32(0, true)).toBe(0x04034b50);
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926); // standard check value
  });
});
