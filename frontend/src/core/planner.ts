// Turns the current model state into a concrete session prescription.
// Pure function: buildPrescription(ctx). The output is stored with the
// workout, so the data always contains *what was prescribed* next to *what
// was done* – important for later analysis of the algorithm itself.

import type { Block, PresSet, Prescription, ReadinessClass } from "../lib/types";
import { phasedRir, READINESS_ADJUST, targetRir } from "./adaptation";
import * as C from "./catalog";
import { pyRound } from "./num";
import { chooseVariation, holdPrescription, loadFor, roundTo } from "./strength";

export const MAIN_REST_S = 180, ACC_REST_S = 90, BW_REST_S = 75;

export interface PlanContext {
  workout_type: string;
  week: number;
  deload: boolean;
  readiness: ReadinessClass;
  slot_choices: Record<string, string>;
  volume_adj: Record<string, number>;
  e1rm: Record<string, number>;
  bw_capacity: Record<string, number>;
  bw_current: Record<string, string>;
  hold: Record<string, [number | null, number]>;
  bodyweight_kg: number;
  equipment: Record<string, boolean>;
  low_impact: boolean;
  hiit_level: number;
  zone2_min: number;
  cardio_test: "cooper" | "ukk";
  program: string;
  program_week: number; // weeks since the programme was chosen (1 = first week)
}

export function planContext(workoutType: string, o: Partial<PlanContext> = {}): PlanContext {
  return {
    workout_type: workoutType, week: 1, deload: false, readiness: "green", slot_choices: C.defaultSlotChoices(),
    volume_adj: {}, e1rm: {}, bw_capacity: {}, bw_current: {}, hold: {}, bodyweight_kg: 80,
    equipment: { door: true, table: false }, low_impact: true, hiit_level: 0, zone2_min: 30, cardio_test: "cooper",
    program: "standard", program_week: 1,
    ...o,
  };
}

function setsFor(base: number, role: string, group: string, ctx: PlanContext): number {
  if (ctx.deload) return Math.max(1, Math.ceil(base / 2));
  const adj = READINESS_ADJUST[ctx.readiness];
  let n = base + (ctx.volume_adj[group] ?? 0);
  n += role === "main" ? adj.set_delta_main : adj.set_delta_accessory;
  return Math.max(1, n);
}

const rirFor = (role: string, ctx: PlanContext) =>
  Math.min(4, (C.programOf(ctx.program).phases
    ? phasedRir(ctx.program_week, ctx.week, role, ctx.deload)
    : targetRir(ctx.week, role, ctx.deload)) + READINESS_ADJUST[ctx.readiness].rir_delta);

function warmups(workLoad: number, increment: number): PresSet[] {
  if (workLoad <= 0) return [];
  const scheme: [number, number][] = workLoad >= 40 ? [[0.5, 8], [0.7, 4], [0.85, 2]] : [[0.5, 8], [0.75, 4]];
  return scheme.map(([p, r]) => ({ type: "warmup", load: roundTo(workLoad * p, increment), reps: r, rir: null }));
}

function loadedBlock(slot: C.Slot, ctx: PlanContext, test: boolean): Block {
  let exId = ctx.slot_choices[slot.id] ?? slot.options[0];
  if (!slot.options.includes(exId)) exId = slot.options[0];
  const ex = C.EXERCISES[exId];
  const e1rm = ctx.e1rm[exId];
  const rir = rirFor(slot.role, ctx);
  const targetReps = slot.rep_min + Math.floor((slot.rep_max - slot.rep_min) / 2);
  const block: Block = {
    key: slot.id, exercise_id: exId, name: ex.name, kind: "loaded",
    label: slot.label, role: slot.role, group: slot.group, cues: [...(slot.cues ?? ex.cues)],
    increment_kg: ex.increment_kg, per_hand: ex.per_hand,
    rep_min: slot.rep_min, rep_max: slot.rep_max, target_rir: rir,
    rest_s: slot.rest_s ?? (slot.role === "main" ? MAIN_REST_S : ACC_REST_S),
    calibrate: e1rm === undefined, test: false, sets: [],
  };
  const prog = C.programOf(ctx.program);
  if (test && e1rm) {
    const load = roundTo(loadFor(e1rm, prog.test_reps ?? 5, 0), ex.increment_kg);
    Object.assign(block, { test: true, target_rir: 0, rest_s: slot.rest_s ?? MAIN_REST_S });
    block.sets = [...warmups(load, ex.increment_kg), { type: "test", load, reps: null, rir: 0 }];
    if (prog.test_backoff) {
      // Back to normal training after the test: the remaining work sets at the usual load.
      const work = roundTo(loadFor(e1rm, targetReps, rir), ex.increment_kg);
      for (let i = 1; i < slot.sets; i++) block.sets.push({ type: "work", load: work, reps: targetReps, rir });
      block.target_rir = rir;
    }
    return block;
  }
  const n = setsFor(slot.sets, slot.role, slot.group, ctx);
  const load = e1rm ? roundTo(loadFor(e1rm, targetReps, rir), ex.increment_kg) : null;
  if (load && (slot.warmup ?? slot.role === "main")) block.sets.push(...warmups(load, ex.increment_kg));
  for (let i = 0; i < n; i++) block.sets.push({ type: "work", load, reps: targetReps, rir });
  return block;
}

function ladder(ids: string[], ctx: PlanContext): [string, number][] {
  const out: [string, number][] = [];
  for (const id of ids) {
    const ex = C.EXERCISES[id];
    if (C.available(ex, ctx.equipment, ctx.low_impact) && ex.bw_factor !== null) out.push([id, ex.bw_factor]);
  }
  return out;
}

const CALIBRATION_START: Record<string, string> = {
  push: "pushup_knee", squat: "split_squat", hinge: "hip_thrust_sofa", pull: "door_towel_row",
};

function bwBlock(fs: C.FamilySlot, ctx: PlanContext, test: boolean): Block {
  if (fs.family === "core") return holdBlock(fs, ctx, test);
  const lad = ladder(fs.ladder ?? C.FAMILIES[fs.family], ctx);
  const rir = rirFor("bodyweight", ctx);
  const cap = ctx.bw_capacity[fs.family];
  const current = ctx.bw_current[fs.family];
  let eid: string, target: number, pred: number | null;
  if (cap === undefined) {
    // Calibration: start from a conservative default variation.
    const ids = lad.map(([e]) => e);
    const def = fs.start ?? CALIBRATION_START[fs.family];
    eid = ids.includes(current) ? current : ids.includes(def) ? def : ids[0];
    target = 10;
    pred = null;
  } else {
    const ch = chooseVariation(cap, ctx.bodyweight_kg, lad, current, rir, fs.rep_min, fs.rep_max);
    [eid, target, pred] = [ch.exercise_id, ch.target_reps, ch.predicted_rtf];
  }
  const ex = C.EXERCISES[eid];
  const block: Block = {
    key: fs.key ?? `home_${fs.family}`, exercise_id: eid, name: ex.name, kind: "bodyweight",
    family: fs.family, label: fs.label ?? C.FAMILY_NAMES[fs.family], group: fs.group, role: "bodyweight",
    cues: [...ex.cues], needs: ex.needs, superset: fs.superset,
    rep_min: fs.rep_min, rep_max: fs.rep_max, target_rir: rir, rest_s: fs.rest_s ?? BW_REST_S,
    calibrate: cap === undefined, predicted_rtf: pred, test,
    ladder: lad.map(([e]) => e), sets: [],
  };
  if (test) {
    Object.assign(block, { target_rir: 0, superset: null, rest_s: 180 });
    block.sets = [{ type: "test", load: null, reps: null, rir: 0 }];
    return block;
  }
  const n = setsFor(fs.sets, "accessory", fs.group, ctx);
  block.sets = Array.from({ length: n }, () => ({ type: "work", load: null, reps: target, rir }));
  return block;
}

function holdBlock(fs: C.FamilySlot, ctx: PlanContext, test: boolean): Block {
  const ids = C.FAMILIES.core;
  const [cap0, level0] = ctx.hold.core ?? [null, 1];
  const [level, secs] = holdPrescription(cap0, level0, ids.length);
  const ex = C.EXERCISES[ids[level]];
  const block: Block = {
    key: fs.key ?? "home_core", exercise_id: ex.id, name: ex.name, kind: "hold", family: "core",
    label: C.FAMILY_NAMES.core, group: "core", role: "bodyweight", cues: [...ex.cues],
    superset: null, rest_s: fs.rest_s ?? 45, calibrate: ctx.hold.core === undefined, test,
    ladder: [...ids], sets: [],
  };
  block.sets = test
    ? [{ type: "test", seconds: null }]
    : Array.from({ length: setsFor(fs.sets, "accessory", fs.group, ctx) }, () => ({ type: "work" as const, seconds: secs }));
  return block;
}

function hiitBlock(ctx: PlanContext): Block {
  const lvl = Math.max(0, Math.min(ctx.hiit_level, C.HIIT_LEVELS.length - 1));
  const [rounds0, work, rest] = C.HIIT_LEVELS[lvl];
  const factor = ctx.deload ? 0.5 : READINESS_ADJUST[ctx.readiness].volume_factor;
  const rounds = Math.max(4, pyRound(rounds0 * factor));
  let moves = C.HIIT_MOVES.filter(([, impact]) => !(ctx.low_impact && impact)).map(([m]) => m);
  const off = (ctx.week * 2) % moves.length;
  moves = [...moves.slice(off), ...moves.slice(0, off)].slice(0, 4);
  return {
    key: "hiit", kind: "interval", name: "Intervalle", level: lvl,
    interval: { rounds, work_s: work, rest_s: rest, warmup_s: 300, cooldown_s: 180, moves },
    target_session_rpe: "7–8",
    cues: ["Arbeitsphasen hart (≈ 8/10), aber sauber", "Pausen aktiv: gehen, locker atmen"],
    sets: [{ type: "interval" }],
  };
}

function zone2Block(ctx: PlanContext, minutes?: number): Block {
  let m = minutes || ctx.zone2_min;
  m = ctx.deload ? Math.max(20, pyRound(m * 0.7)) : Math.max(20, pyRound(m * READINESS_ADJUST[ctx.readiness].volume_factor));
  return {
    key: "zone2", kind: "steady", name: "Lockere Ausdauer",
    steady: { minutes: m, options: ["Zügiges Gehen (gern mit Kinderwagen/Familie)", "Lockeres Joggen", "Radfahren"] },
    target_session_rpe: "3–4",
    cues: ["Sprechtest: ganze Sätze müssen möglich sein", "Nasenatmung als Faustregel"],
    sets: [{ type: "steady" }],
  };
}

export function buildPrescription(ctx: PlanContext): Prescription {
  const t = ctx.workout_type;
  const prog = C.programOf(ctx.program);
  const notes: string[] = [];
  const blocks: Block[] = [];
  if (ctx.readiness === "yellow") notes.push("Bereitschaft gelb: etwas mehr Reserve (RIR +1), weniger Zusatzsätze.");
  else if (ctx.readiness === "red") notes.push("Bereitschaft rot: stark reduziert. Erwäge stattdessen eine Erholungseinheit.");
  if (ctx.deload) notes.push("Test- & Entlastungswoche: halbes Volumen, viel Reserve.");
  if (prog.phases && !t.startsWith("bench_")) {
    if (ctx.program_week <= 4) notes.push(`Phase 1 (Woche ${ctx.program_week} von 4): Technik lernen, Gewichte finden – nie bis zum Versagen.`);
    else if (ctx.program_week <= 12) notes.push(`Phase 2 (Woche ${ctx.program_week} von 12): konsequent steigern, 1–2 Wdh. Reserve.`);
    else notes.push(`Woche ${ctx.program_week}: Die 12 Wochen sind um – Zeit, den Plan zu überprüfen.`);
  }

  if (["gym_a", "gym_b", "bench_gym_a", "bench_gym_b"].includes(t)) {
    const session = t.replace("bench_", "");
    const test = t.startsWith("bench_");
    for (const it of prog.gym[session as "gym_a" | "gym_b"]) {
      blocks.push("slot" in it ? loadedBlock(it.slot, ctx, test && it.slot.test) : bwBlock(it.fam, ctx, false));
    }
    if (blocks.some((b) => b.calibrate)) {
      notes.push("Kalibrierung: Wähle bei markierten Übungen ein Gewicht, das du ca. im Zielbereich schaffst. "
        + "Nach dem ersten Satz rechnet die App für dich.");
    }
    if (test) {
      notes.push("Testsätze: nach dem Aufwärmen so viele saubere Wiederholungen wie möglich. "
        + "Stoppe, wenn die nächste nicht mehr technisch sauber wäre.");
    }
  } else if (t === "home_strength" || t === "bench_home") {
    const test = t === "bench_home";
    for (const fs of prog.home) blocks.push(bwBlock(fs, ctx, test));
    notes.push(test
      ? "Max-Test: je Übung ein Satz bis zum technischen Versagen, 3 min Pause."
      : prog.home_note || "Supersätze: A1/A2 und B1/B2 abwechselnd – spart Zeit ohne Effektverlust.");
  } else if (t === "hiit") {
    blocks.push(hiitBlock(ctx));
  } else if (t === "zone2") {
    blocks.push(zone2Block(ctx));
  } else if (t === "recovery") {
    blocks.push(zone2Block(ctx, 25));
    blocks.push({ key: "mobility", kind: "mobility", name: "Mobility", items: [...C.MOBILITY_ROUTINE], sets: [{ type: "done" }] });
  } else if (t === "bench_cardio") {
    const proto = ctx.cardio_test;
    blocks.push({
      key: "cardio_test", kind: "cardio_test", name: "Ausdauertest", protocol: proto,
      cues: proto === "cooper"
        ? ["12 Minuten so weit wie möglich laufen/gehen, gleichmäßiges Tempo", "Flache Strecke, Distanz per Handy-GPS messen"]
        : ["2 km so schnell wie möglich GEHEN (nicht laufen)", "Zeit und Puls direkt am Ende notieren (Pulsuhr oder 15 s zählen × 4)"],
      sets: [{ type: "test" }],
    });
    notes.push("Vorher 5–10 min locker aufwärmen. Bei Brustschmerz, Schwindel o. Ä. sofort abbrechen.");
  } else {
    throw new Error(`unknown workout type ${t}`);
  }
  return { type: t, title: C.workoutTypes(ctx.program)[t], week: ctx.week, deload: ctx.deload, readiness: ctx.readiness, notes, blocks };
}
