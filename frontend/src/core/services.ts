// Application services: glue between the local SQLite database and the pure
// training engine. Ported 1:1 from the former Python backend; the golden
// scenario test (scenario.test.ts) guarantees identical behaviour.

import * as A from "./adaptation";
import * as C from "./catalog";
import { addDays, diffDays, weekday } from "./dates";
import { DB, LOCAL_USER, type Row } from "./db";
import { fmean, pyRound } from "./num";
import { buildPrescription, planContext, type PlanContext } from "./planner";
import * as S from "./strength";

export const DEFAULT_BW = 80.0;
const UID = LOCAL_USER;

export class NotFound extends Error {}
export class Conflict extends Error {
  constructor(msg: string, public data: Record<string, unknown> = {}) { super(msg); }
}
export class Invalid extends Error {}

export interface Env {
  now(): Date;
  newId(): string;
}

const J = JSON.stringify;
const iso = (t: Date) => t.toISOString().slice(0, 19) + "+00:00";

export class Services {
  constructor(private db: DB, private env: Env) {}

  private stamp() { return iso(this.env.now()); }

  // ------------------------------------------------------------- profile
  ensureProfile() {
    this.db.run(
      "INSERT OR IGNORE INTO profile (user_id, schedule_json, slot_choices_json, equipment_json, updated_at) VALUES (?,?,?,?,?)",
      [UID, J(C.DEFAULT_SCHEDULE), J(C.defaultSlotChoices()), J({ door: true, table: false }), this.stamp()]);
  }

  getProfile() {
    this.ensureProfile();
    const r = this.db.get("SELECT * FROM profile WHERE user_id = ?", [UID])!;
    return {
      birth_year: r.birth_year, sex: r.sex, height_cm: r.height_cm, experience: r.experience,
      low_impact: !!r.low_impact, cardio_test: r.cardio_test as "cooper" | "ukk",
      schedule: JSON.parse(r.schedule_json) as Record<string, string>,
      slot_choices: { ...C.defaultSlotChoices(r.program), ...JSON.parse(r.slot_choices_json) } as Record<string, string>,
      equipment: JSON.parse(r.equipment_json) as Record<string, boolean>,
      parq: JSON.parse(r.parq_json ?? "null"),
      onboarded: !!r.onboarded,
      program: (r.program ?? "standard") as string,
      program_start: (r.program_start ?? null) as string | null,
    };
  }

  /** Weeks since the programme was chosen, 1 = first week. */
  programWeek(prof: { program_start: string | null }, today: string): number {
    return prof.program_start ? Math.max(1, Math.floor(diffDays(today, prof.program_start) / 7) + 1) : 1;
  }

  /** Start weights of a programme, for exercises the app has no estimate for yet.
   *  The seed is the e1RM at which the first prescription equals the start weight. */
  private seedProgram(program: string, today: string) {
    const prog = C.programOf(program);
    for (const [exId, load] of Object.entries(prog.seeds)) {
      const key = `e1rm:${exId}`;
      if (this.getState(key)) continue;
      const slot = C.gymSlots(prog).find((s) => s.options.includes(exId));
      if (!slot) continue;
      const reps = slot.rep_min + Math.floor((slot.rep_max - slot.rep_min) / 2);
      const e1rm = S.epley1rm(load, reps, 3);
      this.setState(key, { value: e1rm, variance: (0.1 * e1rm) ** 2, d: today, source: "seed", observation: load });
    }
  }

  updateProfile(data: Record<string, any>, today: string = iso(this.env.now()).slice(0, 10)) {
    const cur: Record<string, any> = this.getProfile();
    const switched = data.program !== undefined && data.program !== null && data.program !== cur.program;
    for (const [k, v] of Object.entries(data)) if (v !== null && v !== undefined) cur[k] = v;
    for (const [sid, ex] of Object.entries(cur.slot_choices as Record<string, string>)) {
      if (!(sid in C.SLOTS) || !C.SLOTS[sid].options.includes(ex)) throw new Invalid(`Ungültige Übungswahl für ${sid}`);
    }
    const sched = cur.schedule as Record<string, string>;
    const keys = Object.keys(sched).sort().join(",");
    if (keys !== "0,1,2,3,4,5,6" || Object.values(sched).some((v) => !C.SCHEDULE_CHOICES.includes(v))) {
      throw new Invalid("Ungültiger Wochenplan");
    }
    this.db.run(
      "UPDATE profile SET birth_year=?, sex=?, height_cm=?, experience=?, low_impact=?, cardio_test=?,"
      + " schedule_json=?, slot_choices_json=?, equipment_json=?, parq_json=?, onboarded=?, updated_at=? WHERE user_id=?",
      [cur.birth_year, cur.sex, cur.height_cm, cur.experience, cur.low_impact ? 1 : 0, cur.cardio_test,
        J(sched), J(cur.slot_choices), J(cur.equipment), J(cur.parq), cur.onboarded ? 1 : 0, this.stamp(), UID]);
    if (switched) {
      this.db.run("UPDATE profile SET program=?, program_start=? WHERE user_id=?", [cur.program, today, UID]);
      this.seedProgram(cur.program, today);
    }
    return this.getProfile();
  }

  // ---------------------------------------------------- readiness & body
  putReadiness(d: string, data: Record<string, any>) {
    const r: A.Readiness = { sleep_quality: data.sleep_quality, energy: data.energy, soreness: data.soreness, stress: data.stress, sleep_hours: data.sleep_hours ?? null };
    const comp = A.readinessComposite(r);
    const hist = this.db.all<{ composite: number }>(
      "SELECT composite FROM readiness WHERE user_id=? AND date<? ORDER BY date DESC LIMIT 28", [UID, d]).map((x) => x.composite).reverse();
    const [cls, z] = A.readinessClass(comp, hist, r.sleep_hours ?? null);
    this.db.run(
      "INSERT INTO readiness (user_id, date, sleep_quality, sleep_hours, energy, soreness, stress, resting_hr,"
      + " steps, composite, class, zscore, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
      + " ON CONFLICT(user_id, date) DO UPDATE SET sleep_quality=excluded.sleep_quality,"
      + " sleep_hours=excluded.sleep_hours, energy=excluded.energy, soreness=excluded.soreness,"
      + " stress=excluded.stress, resting_hr=excluded.resting_hr, steps=COALESCE(excluded.steps, steps),"
      + " composite=excluded.composite, class=excluded.class, zscore=excluded.zscore",
      [UID, d, r.sleep_quality, r.sleep_hours ?? null, r.energy, r.soreness, r.stress, data.resting_hr ?? null,
        data.steps ?? null, comp, cls, z, this.stamp()]);
    const advice = {
      green: "Gut erholt – Training wie geplant.",
      yellow: "Etwas angeschlagen – Plan wird leicht reduziert.",
      red: "Deutlich unter deinem Normalwert – Erholungseinheit empfohlen.",
    }[cls];
    return { date: d, composite: pyRound(comp, 2), class: cls, zscore: z, advice };
  }

  getReadiness(d: string): Row | null {
    return this.db.get("SELECT * FROM readiness WHERE user_id=? AND date=?", [UID, d]) ?? null;
  }

  putBody(d: string, weight: number | null, waist: number | null) {
    this.db.run(
      "INSERT INTO body_metrics (user_id, date, weight_kg, waist_cm, created_at) VALUES (?,?,?,?,?)"
      + " ON CONFLICT(user_id, date) DO UPDATE SET weight_kg=COALESCE(excluded.weight_kg, weight_kg),"
      + " waist_cm=COALESCE(excluded.waist_cm, waist_cm)",
      [UID, d, weight, waist, this.stamp()]);
  }

  weightSeries(): A.Point[] {
    return this.db.all<{ date: string; weight_kg: number }>(
      "SELECT date, weight_kg FROM body_metrics WHERE user_id=? AND weight_kg IS NOT NULL ORDER BY date", [UID])
      .map((r) => [r.date, r.weight_kg]);
  }

  currentBodyweight(): number {
    const tr = A.weightTrend(this.weightSeries());
    return tr.length ? tr[tr.length - 1][1] : DEFAULT_BW;
  }

  bodySummary(today: string) {
    const pts = this.weightSeries();
    const trend = A.weightTrend(pts);
    const from = addDays(today, -21);
    const rate = A.slopePerWeek(trend.filter(([d]) => d >= from));
    const waist = this.db.get("SELECT date, waist_cm FROM body_metrics WHERE user_id=? AND waist_cm IS NOT NULL ORDER BY date DESC LIMIT 1", [UID]);
    const last = trend.length ? trend[trend.length - 1][1] : null;
    return {
      latest: pts.length ? { date: pts[pts.length - 1][0], weight_kg: pts[pts.length - 1][1] } : null,
      trend_kg: last,
      rate_kg_per_week: rate !== null ? pyRound(rate, 2) : null,
      rate_pct_per_week: rate !== null && last !== null ? pyRound((100 * rate) / last, 2) : null,
      waist: waist ? { date: waist.date as string, cm: waist.waist_cm as number } : null,
    };
  }

  // --------------------------------------------------------- model state
  getState(key: string): Row | null {
    return this.db.get("SELECT * FROM model_state WHERE user_id=? AND key=?", [UID, key]) ?? null;
  }

  setState(key: string, o: { value: number | null; variance?: number | null; level?: number | null; ref?: string | null; d: string;
    source: string; observation?: number | null; workout_id?: string | null; bodyweight?: number | null }) {
    this.db.run(
      "INSERT INTO model_state (user_id, key, value, variance, level, ref, updated_at) VALUES (?,?,?,?,?,?,?)"
      + " ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value, variance=excluded.variance,"
      + " level=excluded.level, ref=excluded.ref, updated_at=excluded.updated_at",
      [UID, key, o.value, o.variance ?? null, o.level ?? null, o.ref ?? null, this.stamp()]);
    this.db.run(
      "INSERT INTO state_history (user_id, key, date, value, variance, level, ref, observation, bodyweight_kg,"
      + " source, workout_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [UID, key, o.d, o.value, o.variance ?? null, o.level ?? null, o.ref ?? null, o.observation ?? null,
        o.bodyweight ?? null, o.source, o.workout_id ?? null]);
  }

  // ------------------------------------------------------------ mesocycles
  private mesoRow(): Row | undefined {
    return this.db.get("SELECT * FROM mesocycles WHERE user_id=? AND status IN ('active','benchmark') ORDER BY id DESC LIMIT 1", [UID]);
  }

  private weekOf(start: string, today: string) { return Math.floor(diffDays(today, start) / 7) + 1; }

  private plannedSessions(schedule: Record<string, string>, start: string, end: string): number {
    let n = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) if (schedule[String(weekday(d))] !== "rest") n++;
    return n;
  }

  private doneCount(start: string, end: string): number {
    return this.db.scalar("SELECT COUNT(*) FROM workouts WHERE user_id=? AND status='done' AND date BETWEEN ? AND ?", [UID, start, end]);
  }

  private readinessMean(start: string, end: string): [number | null, number] {
    const vals = this.db.all<{ composite: number }>("SELECT composite FROM readiness WHERE user_id=? AND date BETWEEN ? AND ?", [UID, start, end]).map((r) => r.composite);
    return [vals.length ? fmean(vals) : null, vals.length];
  }

  private stagnantFraction(since: string, today: string): number | null {
    const keys = this.db.all<{ key: string }>(
      "SELECT DISTINCT key FROM state_history WHERE user_id=? AND date>=? AND (key LIKE 'e1rm:%' OR key LIKE 'bwcap:%')", [UID, since]).map((r) => r.key);
    const refDay = addDays(today, -14);
    const flags: boolean[] = [];
    for (const k of keys) {
      const nowV = this.db.get("SELECT value FROM state_history WHERE user_id=? AND key=? ORDER BY id DESC LIMIT 1", [UID, k]);
      const old = this.db.get("SELECT value FROM state_history WHERE user_id=? AND key=? AND date<=? ORDER BY id DESC LIMIT 1", [UID, k, refDay]);
      if (!old || !nowV) continue;
      flags.push(nowV.value / old.value - 1 < 0.005);
    }
    return flags.length ? flags.filter(Boolean).length / flags.length : null;
  }

  private blockSignals(meso: Row, schedule: Record<string, string>, today: string): A.BlockSignals {
    const start = meso.start_date as string;
    const weeksDone = Math.floor(diffDays(today, start) / 7);
    const [base, nb] = this.readinessMean(start, addDays(start, 13));
    const [recent, nr] = this.readinessMean(addDays(today, -7), today);
    const drop = base !== null && recent !== null && nb >= 3 && nr >= 3 ? base - recent : null;
    const fortnight = addDays(today, -14);
    const wStart = start > fortnight ? start : fortnight;
    const planned = this.plannedSessions(schedule, wStart, addDays(today, -1));
    const adherence = planned ? this.doneCount(wStart, addDays(today, -1)) / planned : null;
    return { weeks_done: weeksDone, readiness_drop: drop, stagnant_fraction: this.stagnantFraction(start, today), adherence };
  }

  ensureMesocycle(today: string) {
    const prof = this.getProfile();
    let m = this.mesoRow();
    if (!m) {
      this.db.run("INSERT INTO mesocycles (user_id, index_no, start_date, status) VALUES (?,?,?, 'active')", [UID, 1, today]);
      m = this.mesoRow()!;
    }
    if (m.status === "active") {
      const week = this.weekOf(m.start_date, today);
      const decisions = JSON.parse(m.decisions_json);
      if (week - 1 >= A.MIN_WEEKS && !(String(week) in decisions)) {
        const sig = this.blockSignals(m, prof.schedule, today);
        const [go, reason] = A.shouldBenchmark(sig);
        decisions[String(week)] = { benchmark: go, reason, signals: sig };
        this.db.run("UPDATE mesocycles SET decisions_json=? WHERE id=?", [J(decisions), m.id]);
        if (go) this.db.run("UPDATE mesocycles SET status='benchmark', benchmark_start=? WHERE id=?", [today, m.id]);
        m = this.mesoRow()!;
      }
    }
    if (m.status === "benchmark") {
      const done = this.benchDone(m);
      if (C.BENCHMARK_TYPES.every((t) => done.has(t)) || today >= addDays(m.benchmark_start, 7)) {
        this.closeMesocycle(m, today);
        m = this.mesoRow()!;
      }
    }
    return this.mesoDict(m, today);
  }

  private benchDone(m: Row): Set<string> {
    if (!m.benchmark_start) return new Set();
    return new Set(this.db.all<{ type: string }>(
      "SELECT DISTINCT type FROM workouts WHERE user_id=? AND status='done' AND mesocycle_id=? AND type LIKE 'bench_%'", [UID, m.id]).map((r) => r.type));
  }

  private mesoDict(m: Row, today: string) {
    const decisions = JSON.parse(m.decisions_json) as Record<string, any>;
    const ks = Object.keys(decisions);
    const last = ks.length ? decisions[String(Math.max(...ks.map(Number)))] : null;
    return {
      id: m.id as number, index: m.index_no as number, start_date: m.start_date as string, status: m.status as string,
      week: this.weekOf(m.start_date, today), benchmark_start: m.benchmark_start as string | null,
      volume_adj: JSON.parse(m.volume_adj_json) as Record<string, number>, last_decision: last,
      bench_done: [...this.benchDone(m)].sort(),
    };
  }

  closeMesocycle(m: Row, today: string) {
    const start = m.start_date as string;
    const prof = this.getProfile();
    const groups: Record<string, number[]> = { lower: [], push: [], pull: [], core: [] };
    const keyGroup = new Map<string, string>();
    const prog = C.programOf(prof.program);
    for (const s of C.gymSlots(prog)) for (const ex of s.options) if (!keyGroup.has(`e1rm:${ex}`)) keyGroup.set(`e1rm:${ex}`, s.group);
    for (const items of Object.values(prog.gym)) {
      for (const it of items) if ("fam" in it && it.fam.family !== "core") keyGroup.set(`bwcap:${it.fam.family}`, it.fam.group);
    }
    for (const fs of prog.home) keyGroup.set(`bwcap:${fs.family}`, fs.group);
    const details: Record<string, number> = {};
    for (const [key, grp] of keyGroup) {
      const endV = this.db.get("SELECT value FROM state_history WHERE user_id=? AND key=? ORDER BY id DESC LIMIT 1", [UID, key]);
      if (!endV) continue;
      const startV = this.db.get("SELECT value FROM state_history WHERE user_id=? AND key=? AND date<? ORDER BY id DESC LIMIT 1", [UID, key, start])
        ?? this.db.get("SELECT value FROM state_history WHERE user_id=? AND key=? AND date>=? ORDER BY id LIMIT 1", [UID, key, start]);
      const ch = A.safeRatio(endV.value, startV ? startV.value : null);
      if (ch !== null) {
        groups[grp].push(ch);
        details[key] = pyRound(ch, 4);
      }
    }
    const [base, nb] = this.readinessMean(start, addDays(start, 13));
    const [recent, nr] = this.readinessMean(addDays(today, -14), today);
    const drop = base !== null && recent !== null && nb >= 3 && nr >= 3 ? base - recent : null;
    const recovered = drop === null || drop < 0.4;
    const planned = this.plannedSessions(prof.schedule, start, addDays(today, -1));
    const adherence = planned ? this.doneCount(start, addDays(today, -1)) / planned : null;
    const vol = JSON.parse(m.volume_adj_json) as Record<string, number>;
    const groupOut: Record<string, unknown> = {};
    for (const [g, changes] of Object.entries(groups)) {
      const prog = changes.length ? fmean(changes) : null;
      const [nv, reason] = A.recalibrateVolume(vol[g] ?? 0, { group: g, progress: prog, recovered, adherence });
      vol[g] = nv;
      groupOut[g] = { progress: prog !== null ? pyRound(prog, 4) : null, volume_adj: nv, reason };
    }
    const body = this.bodySummary(today);
    const rows: [string, number | null, string][] = [["weight_trend", body.trend_kg, "kg"], ["waist", body.waist ? body.waist.cm : null, "cm"]];
    for (const [testId, val, unit] of rows) {
      if (val !== null) {
        this.db.run("INSERT INTO benchmarks (user_id, mesocycle_id, date, test_id, value, unit) VALUES (?,?,?,?,?,?)", [UID, m.id, today, testId, val, unit]);
      }
    }
    const summary = {
      weeks: diffDays(m.benchmark_start ?? today, start) / 7,
      groups: groupOut, details, readiness_drop: drop, adherence, body,
    };
    this.db.run("UPDATE mesocycles SET status='closed', end_date=?, summary_json=? WHERE id=?", [today, J(summary), m.id]);
    this.db.run("INSERT INTO mesocycles (user_id, index_no, start_date, status, volume_adj_json) VALUES (?,?,?,'active',?)",
      [UID, m.index_no + 1, today, J(vol)]);
    return summary;
  }

  // ---------------------------------------------------------- today / week
  private nextGym(): string {
    const r = this.db.get("SELECT type FROM workouts WHERE user_id=? AND status='done' AND type IN ('gym_a','gym_b','bench_gym_a','bench_gym_b')"
      + " ORDER BY finished_at DESC LIMIT 1", [UID]);
    return r && (r.type as string).endsWith("gym_a") ? "gym_b" : "gym_a";
  }

  static resolveType(kind: string, gymNext: string, meso: { status: string; bench_done: string[] }): string | null {
    if (kind === "rest") return null;
    const t = kind === "gym" ? gymNext : kind;
    if (meso.status === "benchmark") {
      const b = C.BENCHMARK_FOR[t];
      if (b && !meso.bench_done.includes(b)) return b;
    }
    return t;
  }

  todayOverview(today: string) {
    const prof = this.getProfile();
    const meso = this.ensureMesocycle(today);
    const readiness = this.getReadiness(today);
    const kind = prof.schedule[String(weekday(today))];
    const gymNext = this.nextGym();
    let suggestion = Services.resolveType(kind, gymNext, meso);
    const alt = new Set<string>(["recovery"]);
    for (const k of ["gym", "home_strength", "hiit", "zone2"]) {
      const t = Services.resolveType(k, gymNext, meso);
      if (t) alt.add(t);
    }
    if (readiness && readiness.class === "red" && suggestion && !suggestion.startsWith("bench")) suggestion = "recovery";
    const openW = this.db.get("SELECT id, type, date FROM workouts WHERE user_id=? AND status='in_progress' ORDER BY started_at DESC LIMIT 1", [UID]);
    // Week view (Mon..Sun) with a projected gym A/B alternation.
    const monday = addDays(today, -weekday(today));
    const done: Record<string, Row[]> = {};
    for (const r of this.db.all("SELECT id, date, type, session_rpe, duration_min FROM workouts WHERE user_id=? AND"
      + " status='done' AND date BETWEEN ? AND ? ORDER BY finished_at", [UID, monday, addDays(monday, 6)])) {
      (done[r.date] ??= []).push(r);
    }
    const week = [];
    let proj = gymNext;
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      const k = prof.schedule[String(i)];
      let planned: string | null = null;
      const already = d === today && !!done[d]?.length;
      if (d >= today && k !== "rest" && !already) {
        planned = Services.resolveType(k, proj, meso);
        if (k === "gym") proj = proj === "gym_a" ? "gym_b" : "gym_a";
      }
      week.push({ date: d, planned, kind: k, done: done[d] ?? [] });
    }
    return {
      date: today, suggestion, scheduled_kind: kind, alternatives: [...alt].sort(), readiness, mesocycle: meso, week,
      open_workout: openW ?? null, body: this.bodySummary(today), onboarded: prof.onboarded, workout_types: C.workoutTypes(prof.program),
    };
  }

  // -------------------------------------------------------------- workouts
  buildContext(wtype: string, meso: ReturnType<Services["mesoDict"]>, readinessCls: A.RClass, today: string): PlanContext {
    const prof = this.getProfile();
    const ctx = planContext(wtype, {
      week: Math.min(meso.week, 6),
      deload: (C.programOf(prof.program).deload ?? true)
        && meso.status === "benchmark" && !wtype.startsWith("bench_") && wtype !== "recovery",
      readiness: readinessCls, slot_choices: prof.slot_choices, volume_adj: meso.volume_adj,
      bodyweight_kg: this.currentBodyweight(), equipment: prof.equipment, low_impact: prof.low_impact,
      cardio_test: prof.cardio_test, program: prof.program, program_week: this.programWeek(prof, today),
    });
    for (const r of this.db.all("SELECT * FROM model_state WHERE user_id=?", [UID])) {
      const k = r.key as string;
      const i = k.indexOf(":");
      const kind = i >= 0 ? k.slice(0, i) : k;
      const name = i >= 0 ? k.slice(i + 1) : "";
      if (kind === "e1rm" && r.value) ctx.e1rm[name] = r.value;
      else if (kind === "bwcap" && r.value) {
        ctx.bw_capacity[name] = r.value;
        if (r.ref) ctx.bw_current[name] = r.ref;
      } else if (kind === "hold") ctx.hold[name] = [r.value, r.level ?? 1];
      else if (k === "hiit") ctx.hiit_level = Math.trunc(r.level || 0);
      else if (k === "zone2") ctx.zone2_min = Math.trunc(r.value || 30);
    }
    return ctx;
  }

  createWorkout(wtype: string, today: string) {
    if (!(wtype in C.WORKOUT_TYPES)) throw new Invalid("Unbekannter Einheitentyp");
    const open = this.db.get("SELECT id FROM workouts WHERE user_id=? AND status='in_progress'", [UID]);
    if (open) throw new Conflict("Es läuft bereits eine Einheit", { workout_id: open.id });
    const meso = this.ensureMesocycle(today);
    const rd = this.getReadiness(today);
    const cls = (rd ? rd.class : "green") as A.RClass;
    const pres = buildPrescription(this.buildContext(wtype, meso, cls, today));
    const wid = this.env.newId();
    this.db.run(
      "INSERT INTO workouts (id, user_id, mesocycle_id, meso_week, date, type, status, started_at, readiness_class,"
      + " prescription_json) VALUES (?,?,?,?,?,?, 'in_progress', ?,?,?)",
      [wid, UID, meso.id, meso.week, today, wtype, this.stamp(), cls, J(pres)]);
    return this.getWorkout(wid);
  }

  getWorkout(wid: string) {
    const w = this.db.get("SELECT * FROM workouts WHERE id=? AND user_id=?", [wid, UID]);
    if (!w) throw new NotFound("Einheit nicht gefunden");
    const sets = this.db.all("SELECT * FROM sets WHERE workout_id=? ORDER BY block_key, set_index", [wid]);
    const { prescription_json, result_json, ...rest } = w;
    return { ...rest, prescription: JSON.parse(prescription_json), result: JSON.parse(result_json ?? "null"), sets };
  }

  upsertSet(wid: string, setId: string, data: Record<string, any>) {
    const w = this.db.get("SELECT status, prescription_json FROM workouts WHERE id=? AND user_id=?", [wid, UID]);
    if (!w) throw new NotFound("Einheit nicht gefunden");
    if (w.status !== "in_progress") throw new Conflict("Einheit ist bereits abgeschlossen");
    const pres = JSON.parse(w.prescription_json);
    const block = pres.blocks.find((b: any) => b.key === data.block_key);
    if (!block) throw new Invalid("Unbekannter Block");
    const allowed = new Set<string>([block.exercise_id, ...(block.ladder ?? [])]);
    if (block.key in C.SLOTS) for (const o of C.SLOTS[block.key].options) allowed.add(o);
    if (!allowed.has(data.exercise_id) && data.exercise_id !== block.key) throw new Invalid("Übung passt nicht zum Block");
    const existing = this.db.get("SELECT workout_id, user_id FROM sets WHERE id=?", [setId]);
    if (existing && (existing.workout_id !== wid || existing.user_id !== UID)) throw new Conflict("Satz-ID gehört zu einer anderen Einheit");
    const bw = block.kind === "bodyweight" ? this.currentBodyweight() : null;
    const vals = SET_FIELDS.map((f) => data[f] ?? null);
    this.db.run(
      `INSERT INTO sets (id, workout_id, user_id, ${SET_FIELDS.join(", ")}, bodyweight_kg, logged_at)`
      + ` VALUES (?,?,?,${SET_FIELDS.map(() => "?").join(",")},?,?)`
      + ` ON CONFLICT(id) DO UPDATE SET ${SET_FIELDS.map((f) => `${f}=excluded.${f}`).join(", ")}`,
      [setId, wid, UID, ...vals, bw, this.stamp()]);
    return { id: setId, ok: true };
  }

  deleteSet(wid: string, setId: string) {
    const w = this.db.get("SELECT status FROM workouts WHERE id=? AND user_id=?", [wid, UID]);
    if (!w) throw new NotFound("Einheit nicht gefunden");
    if (w.status !== "in_progress") throw new Conflict("Einheit ist bereits abgeschlossen");
    this.db.run("DELETE FROM sets WHERE id=? AND workout_id=? AND user_id=?", [setId, wid, UID]);
  }

  abandonWorkout(wid: string) {
    const n = this.db.run("UPDATE workouts SET status='abandoned', finished_at=? WHERE id=? AND user_id=? AND status='in_progress'", [this.stamp(), wid, UID]);
    if (!n) throw new NotFound("Keine laufende Einheit mit dieser ID");
  }

  private daysSince(row: Row | null, today: string): number {
    if (!row) return 0;
    return Math.max(0, diffDays(today, (row.updated_at as string).slice(0, 10)));
  }

  finishWorkout(wid: string, sessionRpe: number, durationMin: number, notes: string | null, today: string) {
    const w = this.getWorkout(wid) as Row;
    if (w.status !== "in_progress") throw new Conflict("Einheit ist nicht mehr offen");
    const pres = w.prescription;
    const prof = this.getProfile();
    const bw = this.currentBodyweight();
    const byBlock: Record<string, Row[]> = {};
    for (const s of w.sets as Row[]) (byBlock[s.block_key] ??= []).push(s);
    const changes: Row[] = [];
    const hints: string[] = [];
    const benchRows: [string, number, string, unknown][] = [];

    for (const b of pres.blocks) {
      const logged = byBlock[b.key] ?? [];
      const kind = b.kind;
      if (kind === "loaded") {
        const perEx = new Map<string, S.SetObs[]>();
        for (const s of logged) {
          if ((s.set_type === "work" || s.set_type === "test") && s.load_kg && s.reps) {
            if (!perEx.has(s.exercise_id)) perEx.set(s.exercise_id, []);
            perEx.get(s.exercise_id)!.push({ load: s.load_kg, reps: s.reps, rir: s.rir ?? 2, test: s.set_type === "test" });
          }
        }
        for (const [exId, obs] of perEx) {
          const ch = this.kalmanStep(`e1rm:${exId}`, obs, today, wid, false);
          ch.label = C.EXERCISES[exId].name;
          changes.push(ch);
          if (obs.some((o) => o.test)) benchRows.push([`e1rm:${exId}`, ch.observation, "kg", { sets: obs }]);
        }
      } else if (kind === "bodyweight") {
        const fam = b.family as string;
        const obs: S.SetObs[] = [];
        let used: string | null = null;
        for (const s of logged) {
          if ((s.set_type === "work" || s.set_type === "test") && s.reps) {
            const ex = C.EXERCISES[s.exercise_id];
            obs.push({ load: (ex.bw_factor || 0.5) * (s.bodyweight_kg || bw), reps: s.reps, rir: s.rir ?? 2, test: s.set_type === "test" });
            used = s.exercise_id;
            if (s.set_type === "test") benchRows.push([`max_reps:${used}`, s.reps, "reps", {}]);
          }
        }
        if (obs.length) {
          const ch = this.kalmanStep(`bwcap:${fam}`, obs, today, wid, true, used, bw);
          ch.label = C.FAMILY_NAMES[fam];
          changes.push(ch);
          let top = logged[0];
          for (const s of logged) if ((s.reps || 0) + (s.rir || 0) > (top.reps || 0) + (top.rir || 0)) top = s;
          if ((top.reps || 0) >= (b.rep_max ?? 20) && (top.rir || 0) >= 2) hints.push(`${C.FAMILY_NAMES[fam]}: Nächstes Mal schwerere Variante.`);
          if (obs.some((o) => o.test)) benchRows.push([`bwcap:${fam}`, ch.after, "kg", { bodyweight: bw }]);
        }
      } else if (kind === "hold") {
        const secs = logged.map((s) => s.seconds).filter(Boolean) as number[];
        if (secs.length) {
          const exId = logged[logged.length - 1].exercise_id as string;
          const idx = C.FAMILIES.core.indexOf(exId);
          const lvl = idx >= 0 ? idx : 1;
          const prev = this.getState("hold:core");
          const capPrev = prev && prev.level === lvl ? prev.value : null;
          const maxS = Math.max(...secs);
          const cap = S.holdUpdate(capPrev, maxS);
          this.setState("hold:core", { value: cap, level: lvl, ref: exId, d: today, source: "session", observation: maxS, workout_id: wid });
          changes.push({ key: "hold:core", label: "Rumpf (Halten)", before: capPrev, after: pyRound(cap, 1), unit: "s" });
          if (logged.some((s) => s.set_type === "test")) benchRows.push(["hold_max:" + exId, maxS, "s", {}]);
        }
      } else if (kind === "interval") {
        const st = this.getState("hiit");
        const lvl = st && st.level !== null ? Math.trunc(st.level) : 0;
        const doneRounds = Math.max(0, ...logged.map((s) => s.rounds || 0));
        const completed = doneRounds >= b.interval.rounds;
        const nv = A.hiitNextLevel(lvl, C.HIIT_LEVELS.length, sessionRpe, completed);
        this.setState("hiit", { value: sessionRpe, level: nv, d: today, source: "session", observation: doneRounds, workout_id: wid });
        changes.push({ key: "hiit", label: "Intervall-Stufe", before: lvl + 1, after: nv + 1, unit: "" });
      } else if (kind === "steady" && pres.type === "zone2") {
        const st = this.getState("zone2");
        const cur = st && st.value ? Math.trunc(st.value) : 30;
        const mins = logged.length ? Math.max(...logged.map((s) => (s.seconds || 0) / 60)) : durationMin || 0;
        const completed = mins >= 0.9 * b.steady.minutes;
        const nv = A.zone2NextMinutes(cur, sessionRpe, completed, C.ZONE2_MIN, C.ZONE2_MAX, C.ZONE2_STEP);
        this.setState("zone2", { value: nv, d: today, source: "session", observation: mins, workout_id: wid });
        changes.push({ key: "zone2", label: "Zone-2-Dauer", before: cur, after: nv, unit: "min" });
      } else if (kind === "cardio_test" && logged.length) {
        const s = logged[0];
        const raw = { distance_m: s.distance_m, seconds: s.seconds, avg_hr: s.avg_hr };
        let vo2: number | null = null;
        if (b.protocol === "cooper" && s.distance_m) vo2 = A.vo2maxCooper(s.distance_m);
        else if (b.protocol === "ukk" && s.seconds && s.avg_hr) {
          const age = prof.birth_year ? Number(today.slice(0, 4)) - prof.birth_year : null;
          if (age && prof.height_cm && prof.sex) {
            const bmi = bw / (prof.height_cm / 100) ** 2;
            vo2 = A.vo2maxUkk(s.seconds / 60, s.avg_hr, age, bmi, prof.sex);
          } else {
            hints.push("Für die VO₂max-Schätzung bitte Geburtsjahr, Geschlecht und Größe im Profil angeben.");
          }
        }
        if (vo2 !== null) {
          benchRows.push(["vo2max", vo2, "ml/kg/min", { protocol: b.protocol, ...raw }]);
          changes.push({ key: "vo2max", label: "VO₂max (geschätzt)", before: null, after: vo2, unit: "ml/kg/min" });
        }
      }
    }
    for (const [testId, val, unit, raw] of benchRows) {
      this.db.run("INSERT INTO benchmarks (user_id, mesocycle_id, date, test_id, value, unit, raw_json, workout_id) VALUES (?,?,?,?,?,?,?,?)",
        [UID, w.mesocycle_id, today, testId, val, unit, J(raw), wid]);
    }
    const result = { changes, hints, benchmarks: benchRows.length, load: pyRound(sessionRpe * durationMin, 1) };
    this.db.run("UPDATE workouts SET status='done', finished_at=?, session_rpe=?, duration_min=?, notes=?, result_json=? WHERE id=?",
      [this.stamp(), sessionRpe, durationMin, notes, J(result), wid]);
    return result;
  }

  private kalmanStep(key: string, obs: S.SetObs[], today: string, wid: string, bodyweight: boolean, ref: string | null = null, bw: number | null = null): Row {
    const so = S.sessionObservation(obs, bodyweight);
    if (!so) throw new Error("no usable observation");
    const prev = this.getState(key);
    let est: S.Estimate | null = null;
    if (prev && prev.value) {
      est = S.predict({ mean: prev.value, var: prev.variance || (0.1 * prev.value) ** 2 }, this.daysSince(prev, today));
    }
    const [z, rel] = so;
    const nw = S.update(est, z, rel);
    this.setState(key, {
      value: pyRound(nw.mean, 2), variance: nw.var, ref: ref || (prev ? prev.ref : null), d: today,
      source: obs.some((o) => o.test) ? "test" : "session", observation: pyRound(z, 2), workout_id: wid, bodyweight: bw,
    });
    const before = prev ? prev.value : null;
    return {
      key, before, after: pyRound(nw.mean, 1), sd: pyRound(S.sd(nw), 1), observation: pyRound(z, 1), unit: "kg",
      delta_pct: before ? pyRound(100 * (nw.mean / before - 1), 1) : null,
    };
  }

  listWorkouts(limit = 50) {
    return this.db.all("SELECT id, date, type, status, session_rpe, duration_min, meso_week, readiness_class FROM workouts"
      + " WHERE user_id=? ORDER BY started_at DESC LIMIT ?", [UID, limit]);
  }

  // -------------------------------------------------------------- progress
  progress(today: string) {
    const series: Record<string, { label: string; unit: string; points: { date: string; value: number; sd: number | null }[] }> = {};
    for (const r of this.db.all("SELECT key, date, value, variance, bodyweight_kg FROM state_history WHERE user_id=?"
      + " AND (key LIKE 'e1rm:%' OR key LIKE 'bwcap:%') ORDER BY id", [UID])) {
      const [kind, name] = (r.key as string).split(/:(.*)/s);
      let label: string, unit: string, v: number, sd: number | null;
      if (kind === "e1rm") {
        [label, unit, v, sd] = [C.EXERCISES[name].name, "kg e1RM", r.value, (r.variance || 0) ** 0.5];
      } else {
        const ref = C.EXERCISES[REFERENCE_VARIATION[name]];
        v = S.rtfFor(r.value, ref.bw_factor! * (r.bodyweight_kg || DEFAULT_BW));
        sd = null;
        [label, unit] = [`${C.FAMILY_NAMES[name]} – max. ${ref.name} (geschätzt)`, "Wdh."];
      }
      const s = (series[r.key] ??= { label, unit, points: [] });
      const point = { date: r.date as string, value: pyRound(v, 1), sd: sd ? pyRound(sd, 1) : null };
      const pts = s.points;
      if (pts.length && pts[pts.length - 1].date === r.date) pts[pts.length - 1] = point;
      else pts.push(point);
    }
    const w = this.weightSeries();
    const trend = A.weightTrend(w);
    const readiness = this.db.all("SELECT date, composite, class, steps FROM readiness WHERE user_id=? AND date>=? ORDER BY date", [UID, addDays(today, -90)]);
    const weekly = this.db.all(
      "SELECT strftime('%Y-%W', date) AS week, MIN(date) AS from_date, COUNT(*) AS sessions,"
      + " ROUND(SUM(COALESCE(session_rpe,0) * COALESCE(duration_min,0))) AS load,"
      + " ROUND(SUM(COALESCE(duration_min,0))) AS minutes"
      + " FROM workouts WHERE user_id=? AND status='done' GROUP BY week ORDER BY week DESC LIMIT 16", [UID]).reverse();
    const benches = this.db.all("SELECT b.date, b.test_id, b.value, b.unit, m.index_no AS block FROM benchmarks b LEFT JOIN mesocycles m"
      + " ON m.id=b.mesocycle_id WHERE b.user_id=? ORDER BY b.date", [UID]);
    const mesos = this.db.all("SELECT * FROM mesocycles WHERE user_id=? ORDER BY id", [UID]).map((r) => ({
      index: r.index_no, start: r.start_date, end: r.end_date, status: r.status, summary: JSON.parse(r.summary_json ?? "null"),
    }));
    return {
      strength: series,
      weight: { raw: w.map(([date, value]) => ({ date, value })), trend: trend.map(([date, value]) => ({ date, value })) },
      body: this.bodySummary(today), readiness, weekly, benchmarks: benches, mesocycles: mesos,
    };
  }
}

export const SET_FIELDS = ["block_key", "exercise_id", "set_index", "set_type", "target_load_kg", "target_reps", "target_rir",
  "target_seconds", "load_kg", "reps", "rir", "seconds", "distance_m", "avg_hr", "rounds"] as const;

export const REFERENCE_VARIATION: Record<string, string> = {
  push: "pushup", squat: "bulgarian_split_squat", hinge: "single_leg_hip_thrust", pull: "door_towel_row",
  rk_squat: "squat_bw", rk_push: "pushup", rk_bridge: "glute_bridge", rk_lunge: "reverse_lunge",
  rk_back: "superman", rk_deadbug: "deadbug", rk_pull: "door_towel_row",
};
