// Exercise catalogue, gym slots and bodyweight progression ladders.
//
// * Gym exercises are *loaded*: their state is an estimated 1RM (e1RM) in kg.
// * Home exercises are *bodyweight ladders*: each variation has an effective-load
//   factor `bw_factor` (fraction of body mass moved). Where published values
//   exist they are used (push-ups: Ebben et al. 2011, Suprak et al. 2011); the
//   rest are explicit heuristics that the Kalman filter compensates for, because
//   the filter tracks *capacity*, not the factors.
// * Holds (planks) use a separate, simple time-based model.

export type ExerciseKind = "loaded" | "bodyweight" | "hold";

export interface Exercise {
  id: string;
  name: string;
  kind: ExerciseKind;
  pattern: string;
  cues: string[];
  increment_kg: number;
  per_hand: boolean;
  family: string | null;
  bw_factor: number | null;
  impact: boolean;
  needs: string | null; // household item required, shown in UI
}

function ex(id: string, name: string, kind: ExerciseKind, pattern: string, cues: string[] = [],
  o: Partial<Pick<Exercise, "increment_kg" | "per_hand" | "family" | "bw_factor" | "needs">> = {}): Exercise {
  return {
    id, name, kind, pattern, cues, increment_kg: o.increment_kg ?? 2.5, per_hand: o.per_hand ?? false,
    family: o.family ?? null, bw_factor: o.bw_factor ?? null, impact: false, needs: o.needs ?? null,
  };
}

// ---------------------------------------------------------------- gym (loaded)
const GYM: Exercise[] = [
  ex("back_squat", "Kniebeuge (Langhantel)", "loaded", "squat", ["Brust hoch, Knie folgen den Zehen", "Tiefe so weit sauber möglich"]),
  ex("goblet_squat", "Goblet Squat (Kurzhantel)", "loaded", "squat", ["Hantel vor der Brust", "Ellbogen zwischen die Knie"], { increment_kg: 2.0 }),
  ex("leg_press", "Beinpresse", "loaded", "squat", ["Rücken bleibt am Polster", "Knie nicht durchstrecken"], { increment_kg: 5.0 }),
  ex("hack_squat", "Hackenschmidt-Kniebeuge", "loaded", "squat", ["Volle kontrollierte Tiefe"], { increment_kg: 5.0 }),

  ex("trap_bar_deadlift", "Kreuzheben (Trap Bar)", "loaded", "hinge", ["Neutraler Rücken", "Boden wegdrücken"]),
  ex("deadlift", "Kreuzheben (Langhantel)", "loaded", "hinge", ["Stange nah am Körper", "Neutraler Rücken"]),
  ex("romanian_deadlift", "Rumänisches Kreuzheben", "loaded", "hinge", ["Hüfte nach hinten schieben", "Dehnung in den Beinbeugern"]),
  ex("hip_thrust", "Hip Thrust (Langhantel/Maschine)", "loaded", "hinge", ["Kinn zur Brust", "Oben Gesäß anspannen"]),
  ex("leg_curl", "Beinbeuger-Maschine", "loaded", "hinge", ["Langsam ablassen"], { increment_kg: 5.0 }),

  ex("bench_press", "Bankdrücken (Langhantel)", "loaded", "h_push", ["Schulterblätter zurück", "Füße fest am Boden"]),
  ex("db_bench_press", "Bankdrücken (Kurzhanteln)", "loaded", "h_push", ["Kontrolliert tief"], { increment_kg: 2.0, per_hand: true }),
  ex("machine_chest_press", "Brustpresse (Maschine)", "loaded", "h_push", ["Schultern unten lassen"], { increment_kg: 5.0 }),

  ex("overhead_press", "Schulterdrücken (Langhantel, stehend)", "loaded", "v_push", ["Gesäß fest", "Stange über dem Mittelfuß"]),
  ex("db_shoulder_press", "Schulterdrücken (Kurzhanteln, sitzend)", "loaded", "v_push", ["Kein Hohlkreuz"], { increment_kg: 2.0, per_hand: true }),
  ex("machine_shoulder_press", "Schulterpresse (Maschine)", "loaded", "v_push", [], { increment_kg: 5.0 }),

  ex("cable_row", "Rudern am Kabel (sitzend)", "loaded", "h_pull", ["Brust raus, Ellbogen nach hinten"], { increment_kg: 5.0 }),
  ex("chest_supported_row", "Rudern brustgestützt (Kurzhanteln)", "loaded", "h_pull", ["Schulterblätter zusammen"], { increment_kg: 2.0, per_hand: true }),
  ex("machine_row", "Rudermaschine (Hammer)", "loaded", "h_pull", [], { increment_kg: 5.0 }),

  ex("lat_pulldown", "Latzug", "loaded", "v_pull", ["Ellbogen zur Hüfte", "Nicht zurücklehnen"], { increment_kg: 5.0 }),
  ex("neutral_pulldown", "Latzug (enger Neutralgriff)", "loaded", "v_pull", [], { increment_kg: 5.0 }),

  ex("db_split_squat", "Bulgarian Split Squat (Kurzhanteln)", "loaded", "single_leg", ["Oberkörper leicht nach vorn"], { increment_kg: 2.0, per_hand: true }),
  ex("db_lunge", "Ausfallschritte (Kurzhanteln)", "loaded", "single_leg", [], { increment_kg: 2.0, per_hand: true }),
  ex("step_up_db", "Step-ups (Kurzhanteln)", "loaded", "single_leg", [], { increment_kg: 2.0, per_hand: true }),

  ex("pallof_press", "Pallof Press (Kabel)", "loaded", "core", ["Becken stabil, nicht verdrehen"], { increment_kg: 2.5 }),
  ex("cable_crunch", "Kabel-Crunch", "loaded", "core", [], { increment_kg: 5.0 }),
];

// ------------------------------------------- home bodyweight ladders (easy -> hard)
const bw = (id: string, name: string, pattern: string, family: string, bw_factor: number | null, cues: string[] = [], needs: string | null = null) =>
  ex(id, name, bw_factor === null ? "hold" : "bodyweight", pattern, cues, { family, bw_factor, needs });

const BW: Exercise[] = [
  // Push: Ebben 2011 (push-up 64 %, knee 49 %, feet elevated ~74 %), Suprak 2011 (incline). Wall/archer heuristic.
  bw("pushup_wall", "Liegestütz an der Wand", "h_push", "push", 0.20, ["Körper gerade"]),
  bw("pushup_incline_table", "Liegestütz erhöht (Tisch)", "h_push", "push", 0.41, ["Hände auf stabiler Tischkante"], "stabiler Tisch"),
  bw("pushup_knee", "Knieliegestütz", "h_push", "push", 0.49, ["Hüfte gestreckt"]),
  bw("pushup_incline_chair", "Liegestütz erhöht (Stuhl/Sofa)", "h_push", "push", 0.55),
  bw("pushup", "Liegestütz", "h_push", "push", 0.64, ["Ellbogen ~45°", "Brust bis knapp über den Boden"]),
  bw("pushup_decline", "Liegestütz Füße erhöht", "h_push", "push", 0.74, ["Füße auf Stuhl/Sofa"]),
  bw("pushup_archer", "Archer-Liegestütz", "h_push", "push", 0.85, ["Ein Arm arbeitet, einer stützt"]),

  // Squat / single-leg: heuristic factors.
  bw("squat_bw", "Kniebeuge (Körpergewicht)", "squat", "squat", 0.50),
  bw("split_squat", "Split Squat", "squat", "squat", 0.62, ["Hinteres Knie zum Boden"]),
  bw("reverse_lunge", "Ausfallschritt rückwärts", "squat", "squat", 0.66),
  bw("bulgarian_split_squat", "Bulgarian Split Squat (Stuhl)", "squat", "squat", 0.78, ["Hinterer Fuß auf Stuhl/Sofa"]),
  bw("bulgarian_split_squat_tempo", "Bulgarian Split Squat 3-1-1 Tempo", "squat", "squat", 0.86, ["3 s ablassen, 1 s Pause"]),
  bw("skater_squat", "Skater Squat", "squat", "squat", 0.94),
  bw("pistol_box", "Pistol Squat auf Box/Sofa", "squat", "squat", 1.00),

  // Hinge: heuristic factors.
  bw("glute_bridge", "Glute Bridge", "hinge", "hinge", 0.35),
  bw("hip_thrust_sofa", "Hip Thrust (Schultern auf Sofa)", "hinge", "hinge", 0.45),
  bw("single_leg_bridge", "Einbeinige Glute Bridge", "hinge", "hinge", 0.55),
  bw("towel_leg_curl", "Beinbeuger-Slides (Handtuch)", "hinge", "hinge", 0.62, ["Glatter Boden, Hüfte oben"]),
  bw("single_leg_hip_thrust", "Einbeiniger Hip Thrust (Sofa)", "hinge", "hinge", 0.70),
  bw("nordic_negative", "Nordic Curl exzentrisch (Füße unter Sofa)", "hinge", "hinge", 0.90, ["Nur langsam ablassen", "Mit Händen abfangen"]),

  // Pull without equipment is the weak spot; door/table rows need sturdy fixtures. Heuristic.
  bw("prone_ytw", "Y-T-W Raises (Bauchlage)", "h_pull", "pull", 0.15, ["Daumen nach oben"]),
  bw("door_towel_row", "Türrudern (Handtuch um Klinke)", "h_pull", "pull", 0.35, ["Tür muss sicher geschlossen sein", "Steiler = leichter"], "Tür + Handtuch"),
  bw("table_row_bent", "Tischrudern Knie gebeugt", "h_pull", "pull", 0.50, ["Nur unter sehr stabilem Tisch!"], "stabiler Tisch"),
  bw("table_row", "Tischrudern Beine gestreckt", "h_pull", "pull", 0.60, [], "stabiler Tisch"),
  bw("table_row_elevated", "Tischrudern Füße erhöht", "h_pull", "pull", 0.70, [], "stabiler Tisch"),

  // Core holds (time-based model).
  bw("plank_knee", "Unterarmstütz auf Knien", "core", "core", null),
  bw("plank", "Unterarmstütz (Plank)", "core", "core", null, ["Gesäß fest, Rippen runter"]),
  bw("plank_long_lever", "Plank mit Ellbogen vor dem Kopf", "core", "core", null),
  bw("plank_rkc", "RKC-Plank (maximale Spannung)", "core", "core", null),
  bw("hollow_hold", "Hollow Body Hold", "core", "core", null, ["Lendenwirbel am Boden"]),
];

export const EXERCISES: Record<string, Exercise> = Object.fromEntries([...GYM, ...BW].map((e) => [e.id, e]));

export const FAMILIES: Record<string, string[]> = {};
for (const e of BW) (FAMILIES[e.family ?? ""] ??= []).push(e.id);

export const FAMILY_NAMES: Record<string, string> = {
  push: "Drücken", squat: "Beine (Kniebeuge)", hinge: "Hüfte/Beinbeuger", pull: "Ziehen", core: "Rumpf",
};

export interface Slot {
  id: string;
  label: string;
  options: string[];
  sets: number;
  rep_min: number;
  rep_max: number;
  role: "main" | "accessory";
  group: string; // recalibration group: lower | push | pull | core
  test: boolean; // AMRAP-tested in benchmark week
}

const slot = (id: string, label: string, options: string[], sets: number, rep_min: number, rep_max: number,
  role: Slot["role"], group: string, test = false): Slot => ({ id, label, options, sets, rep_min, rep_max, role, group, test });

export const GYM_SESSIONS: Record<string, Slot[]> = {
  gym_a: [
    slot("a_squat", "Kniebeuge-Muster", ["back_squat", "goblet_squat", "leg_press", "hack_squat"], 3, 5, 8, "main", "lower", true),
    slot("a_hpush", "Horizontal drücken", ["bench_press", "db_bench_press", "machine_chest_press"], 3, 5, 8, "main", "push", true),
    slot("a_hpull", "Horizontal ziehen", ["cable_row", "chest_supported_row", "machine_row"], 3, 8, 12, "accessory", "pull"),
    slot("a_hinge", "Hüftstreckung", ["romanian_deadlift", "hip_thrust", "leg_curl"], 2, 8, 12, "accessory", "lower"),
    slot("a_core", "Rumpf", ["pallof_press", "cable_crunch"], 2, 10, 15, "accessory", "core"),
  ],
  gym_b: [
    slot("b_hinge", "Kreuzheben", ["trap_bar_deadlift", "deadlift", "romanian_deadlift", "hip_thrust"], 3, 4, 7, "main", "lower", true),
    slot("b_vpush", "Vertikal drücken", ["overhead_press", "db_shoulder_press", "machine_shoulder_press"], 3, 6, 10, "main", "push", true),
    slot("b_vpull", "Vertikal ziehen", ["lat_pulldown", "neutral_pulldown"], 3, 8, 12, "accessory", "pull", true),
    slot("b_single", "Einbeinig", ["db_split_squat", "db_lunge", "step_up_db"], 2, 8, 12, "accessory", "lower"),
    slot("b_core", "Rumpf", ["cable_crunch", "pallof_press"], 2, 10, 15, "accessory", "core"),
  ],
};

export const SLOTS: Record<string, Slot> = Object.fromEntries(
  Object.values(GYM_SESSIONS).flat().map((s) => [s.id, s]));

export interface FamilySlot { family: string; sets: number; rep_min: number; rep_max: number; group: string; superset: string }

// Home strength: antagonist supersets for time efficiency (Iversen et al. 2021).
export const HOME_STRENGTH: FamilySlot[] = [
  { family: "push", sets: 3, rep_min: 6, rep_max: 20, group: "push", superset: "A" },
  { family: "pull", sets: 3, rep_min: 6, rep_max: 20, group: "pull", superset: "A" },
  { family: "squat", sets: 3, rep_min: 6, rep_max: 20, group: "lower", superset: "B" },
  { family: "hinge", sets: 3, rep_min: 6, rep_max: 20, group: "lower", superset: "B" },
  { family: "core", sets: 2, rep_min: 0, rep_max: 0, group: "core", superset: "C" },
];

// Conditioning pool (no equipment): [name, high impact].
export const HIIT_MOVES: [string, boolean][] = [
  ["Marschieren mit hohen Knien", false],
  ["Kniebeuge + Wadenheben", false],
  ["Treppensteigen / Step-ups (Stufe)", false],
  ["Schattenboxen", false],
  ["Mountain Climber langsam", false],
  ["Hampelmann", true],
  ["Burpees", true],
  ["Sprungkniebeugen", true],
  ["Skippings", true],
];

// HIIT progression ladder: [rounds, work_s, rest_s]. Target session RPE 7-8.
export const HIIT_LEVELS: [number, number, number][] = [
  [6, 30, 60], [8, 30, 60], [8, 30, 45], [10, 30, 30],
  [12, 30, 30], [10, 40, 20], [12, 40, 20], [14, 40, 20],
];

export const ZONE2_MIN = 25, ZONE2_MAX = 60, ZONE2_STEP = 5;

export const MOBILITY_ROUTINE = [
  "Katze-Kuh, 10×", "Hüftbeuger-Dehnung, 2×30 s/Seite", "Weltbeste Dehnung, 5×/Seite",
  "Brustwirbel-Rotation, 8×/Seite", "Tiefe Hocke halten, 2×30 s", "Ruhige Bauchatmung, 2 min",
];

export const WORKOUT_TYPES: Record<string, string> = {
  gym_a: "Gym A – Kniebeuge & Drücken",
  gym_b: "Gym B – Kreuzheben & Ziehen",
  home_strength: "Home Kraft (Körpergewicht)",
  hiit: "Home Intervalle (HIIT)",
  zone2: "Ausdauer locker (Zone 2)",
  recovery: "Erholung (Spaziergang + Mobility)",
  bench_gym_a: "Benchmark Gym A",
  bench_gym_b: "Benchmark Gym B",
  bench_home: "Benchmark Home",
  bench_cardio: "Benchmark Ausdauer",
};

export const BENCHMARK_FOR: Record<string, string> = {
  gym_a: "bench_gym_a", gym_b: "bench_gym_b", home_strength: "bench_home", hiit: "bench_cardio", zone2: "bench_cardio",
};
export const BENCHMARK_TYPES = ["bench_gym_a", "bench_gym_b", "bench_home", "bench_cardio"];

export const DEFAULT_SCHEDULE: Record<string, string> = { // ISO weekday 0=Mon
  "0": "gym", "1": "hiit", "2": "home_strength", "3": "gym", "4": "zone2", "5": "home_strength", "6": "rest",
};
export const SCHEDULE_CHOICES = ["gym", "home_strength", "hiit", "zone2", "rest"];

export function defaultSlotChoices(): Record<string, string> {
  return Object.fromEntries(Object.values(SLOTS).map((s) => [s.id, s.options[0]]));
}

export function available(e: Exercise, equipment: Record<string, boolean>, lowImpact: boolean): boolean {
  if (lowImpact && e.impact) return false;
  if (e.needs === "stabiler Tisch" && !(equipment.table ?? false)) return false;
  if (e.needs === "Tür + Handtuch" && !(equipment.door ?? true)) return false;
  return true;
}

export function catalogPayload() {
  return {
    exercises: Object.fromEntries(Object.values(EXERCISES).map((e) => [e.id, {
      name: e.name, kind: e.kind, pattern: e.pattern, cues: [...e.cues], increment_kg: e.increment_kg,
      per_hand: e.per_hand, family: e.family, needs: e.needs,
    }])),
    slots: Object.fromEntries(Object.values(SLOTS).map((s) => [s.id, { label: s.label, options: [...s.options], role: s.role }])),
    families: FAMILIES,
    family_names: FAMILY_NAMES,
    workout_types: WORKOUT_TYPES,
    schedule_choices: [...SCHEDULE_CHOICES],
  };
}
