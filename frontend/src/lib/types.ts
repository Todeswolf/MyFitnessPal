export type ReadinessClass = "green" | "yellow" | "red";

export interface PresSet {
  type: "warmup" | "work" | "test" | "interval" | "steady" | "done";
  load?: number | null;
  reps?: number | null;
  rir?: number | null;
  seconds?: number | null;
}

export interface Block {
  key: string;
  kind: "loaded" | "bodyweight" | "hold" | "interval" | "steady" | "cardio_test" | "mobility";
  name: string;
  exercise_id?: string;
  label?: string;
  role?: string;
  group?: string;
  family?: string;
  cues?: string[];
  needs?: string | null;
  superset?: string | null;
  increment_kg?: number;
  per_hand?: boolean;
  rep_min?: number;
  rep_max?: number;
  target_rir?: number;
  rest_s?: number;
  calibrate?: boolean;
  test?: boolean;
  predicted_rtf?: number | null;
  ladder?: string[];
  level?: number;
  interval?: { rounds: number; work_s: number; rest_s: number; warmup_s: number; cooldown_s: number; moves: string[] };
  steady?: { minutes: number; options: string[] };
  protocol?: "cooper" | "ukk";
  items?: string[];
  target_session_rpe?: string;
  sets: PresSet[];
}

export interface Prescription {
  type: string;
  title: string;
  week: number;
  deload: boolean;
  readiness: ReadinessClass;
  notes: string[];
  blocks: Block[];
}

export interface LoggedSet {
  id: string;
  block_key: string;
  exercise_id: string;
  set_index: number;
  set_type: PresSet["type"];
  target_load_kg?: number | null;
  target_reps?: number | null;
  target_rir?: number | null;
  target_seconds?: number | null;
  load_kg?: number | null;
  reps?: number | null;
  rir?: number | null;
  seconds?: number | null;
  distance_m?: number | null;
  avg_hr?: number | null;
  rounds?: number | null;
}

export interface Workout {
  id: string;
  date: string;
  type: string;
  status: "in_progress" | "done" | "abandoned";
  started_at: string;
  meso_week: number;
  readiness_class: ReadinessClass;
  prescription: Prescription;
  sets: LoggedSet[];
  result?: WorkoutResult | null;
}

export interface Change {
  key: string;
  label: string;
  before: number | null;
  after: number;
  unit: string;
  delta_pct?: number | null;
  sd?: number;
}

export interface WorkoutResult {
  changes: Change[];
  hints: string[];
  benchmarks: number;
  load: number;
}

export interface Mesocycle {
  id: number;
  index: number;
  start_date: string;
  status: "active" | "benchmark" | "closed";
  week: number;
  benchmark_start: string | null;
  volume_adj: Record<string, number>;
  last_decision: { benchmark: boolean; reason: string } | null;
  bench_done: string[];
}

export interface BodySummary {
  latest: { date: string; weight_kg: number } | null;
  trend_kg: number | null;
  rate_kg_per_week: number | null;
  rate_pct_per_week: number | null;
  waist: { date: string; cm: number } | null;
}

export interface Today {
  date: string;
  suggestion: string | null;
  scheduled_kind: string;
  alternatives: string[];
  readiness: { class: ReadinessClass; composite: number; sleep_quality: number; energy: number; soreness: number; stress: number; steps: number | null } | null;
  mesocycle: Mesocycle;
  week: { date: string; planned: string | null; kind: string; done: { id: string; type: string }[] }[];
  open_workout: { id: string; type: string; date: string } | null;
  body: BodySummary;
  onboarded: boolean;
  workout_types: Record<string, string>;
}

export interface Profile {
  birth_year: number | null;
  sex: "m" | "f" | null;
  height_cm: number | null;
  experience: "none" | "beginner" | "intermediate";
  low_impact: boolean;
  cardio_test: "cooper" | "ukk";
  schedule: Record<string, string>;
  slot_choices: Record<string, string>;
  equipment: Record<string, boolean>;
  parq: Record<string, boolean> | null;
  onboarded: boolean;
  program: string;
  program_start: string | null;
}

export interface Catalog {
  exercises: Record<string, { name: string; kind: string; pattern: string; cues: string[]; increment_kg: number; per_hand: boolean; family: string | null; needs: string | null }>;
  slots: Record<string, { label: string; options: string[]; role: string }>;
  families: Record<string, string[]>;
  family_names: Record<string, string>;
  workout_types: Record<string, string>;
  programs: Record<string, { name: string; description: string; schedule: Record<string, string>; gym: Record<string, string[]> }>;
}

export interface Point { date: string; value: number; sd?: number | null }

export interface Progress {
  strength: Record<string, { label: string; unit: string; points: Point[] }>;
  weight: { raw: Point[]; trend: Point[] };
  body: BodySummary;
  readiness: { date: string; composite: number; class: ReadinessClass; steps: number | null }[];
  weekly: { week: string; from_date: string; sessions: number; load: number; minutes: number }[];
  benchmarks: { date: string; test_id: string; value: number; unit: string; block: number }[];
  mesocycles: { index: number; start: string; end: string | null; status: string; summary: any }[];
}
