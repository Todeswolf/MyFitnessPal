// Input validation: the same bounds the former server enforced with Pydantic.
// Even without a server this matters – it protects the data set (and the
// algorithms) from typos and from corrupted imports.

export class ValidationError extends Error {}

type Check = (v: unknown, path: string) => unknown;

const fail = (path: string, msg: string): never => { throw new ValidationError(`${path}: ${msg}`); };

export const optional = (c: Check): Check => (v, p) => (v === undefined || v === null ? null : c(v, p));

export const num = (o: { ge?: number; le?: number; int?: boolean } = {}): Check => (v, p) => {
  if (typeof v !== "number" || !Number.isFinite(v)) return fail(p, "Zahl erwartet");
  if (o.int && !Number.isInteger(v)) return fail(p, "ganze Zahl erwartet");
  if (o.ge !== undefined && v < o.ge) return fail(p, `muss ≥ ${o.ge} sein`);
  if (o.le !== undefined && v > o.le) return fail(p, `muss ≤ ${o.le} sein`);
  return v;
};
export const int = (o: { ge?: number; le?: number } = {}) => num({ ...o, int: true });

export const str = (o: { min?: number; max?: number; pattern?: RegExp } = {}): Check => (v, p) => {
  if (typeof v !== "string") return fail(p, "Text erwartet");
  if (o.min !== undefined && v.length < o.min) return fail(p, "zu kurz");
  if (o.max !== undefined && v.length > o.max) return fail(p, "zu lang");
  if (o.pattern && !o.pattern.test(v)) return fail(p, "ungültiges Format");
  return v;
};

export const oneOf = (...values: string[]): Check => (v, p) => (values.includes(v as string) ? v : fail(p, "ungültiger Wert"));

export const bool: Check = (v, p) => (typeof v === "boolean" ? v : fail(p, "true/false erwartet"));

export const record = (value: Check, maxKeys = 50): Check => (v, p) => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(p, "Objekt erwartet");
  const entries = Object.entries(v);
  if (entries.length > maxKeys) return fail(p, "zu viele Einträge");
  return Object.fromEntries(entries.map(([k, x]) => [k, value(x, `${p}.${k}`)]));
};

/** An object with exactly these fields (unknown fields are rejected). */
export const object = (shape: Record<string, Check>): Check => (v, p) => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(p, "Objekt erwartet");
  for (const k of Object.keys(v)) if (!(k in shape)) fail(`${p}.${k}`, "unbekanntes Feld");
  return Object.fromEntries(Object.entries(shape).map(([k, c]) => [k, c((v as Record<string, unknown>)[k], p ? `${p}.${k}` : k)]));
};

export function parse<T>(c: Check, v: unknown): T {
  return c(v, "") as T;
}

// ------------------------------------------------------------------ schemas
const score = int({ ge: 1, le: 5 });

export const ProfileIn = object({
  birth_year: optional(int({ ge: 1920, le: 2015 })),
  sex: optional(oneOf("m", "f")),
  height_cm: optional(num({ ge: 120, le: 230 })),
  experience: optional(oneOf("none", "beginner", "intermediate")),
  low_impact: optional(bool),
  cardio_test: optional(oneOf("cooper", "ukk")),
  schedule: optional(record(oneOf("gym", "home_strength", "hiit", "zone2", "rest"), 7)),
  slot_choices: optional(record(str({ max: 60 }), 40)),
  equipment: optional(record(bool, 10)),
  parq: optional(record(bool, 12)),
  onboarded: optional(bool),
  program: optional(oneOf("standard", "rekomp")),
});

export const ReadinessIn = object({
  sleep_quality: score, energy: score, soreness: score, stress: score,
  sleep_hours: optional(num({ ge: 0, le: 16 })),
  resting_hr: optional(int({ ge: 30, le: 130 })),
  steps: optional(int({ ge: 0, le: 100_000 })),
});

export const BodyIn = object({
  weight_kg: optional(num({ ge: 30, le: 300 })),
  waist_cm: optional(num({ ge: 40, le: 250 })),
});

export const WorkoutIn = object({ type: str({ max: 30 }) });

export const SetIn = object({
  block_key: str({ max: 40 }),
  exercise_id: str({ max: 60 }),
  set_index: int({ ge: 0, le: 50 }),
  set_type: oneOf("warmup", "work", "test", "interval", "steady", "done"),
  target_load_kg: optional(num({ ge: 0, le: 600 })),
  target_reps: optional(int({ ge: 0, le: 200 })),
  target_rir: optional(num({ ge: 0, le: 10 })),
  target_seconds: optional(int({ ge: 0, le: 36_000 })),
  load_kg: optional(num({ ge: 0, le: 600 })),
  reps: optional(int({ ge: 0, le: 200 })),
  rir: optional(num({ ge: 0, le: 10 })),
  seconds: optional(int({ ge: 0, le: 36_000 })),
  distance_m: optional(num({ ge: 0, le: 100_000 })),
  avg_hr: optional(int({ ge: 30, le: 240 })),
  rounds: optional(int({ ge: 0, le: 100 })),
});

export const FinishIn = object({
  session_rpe: num({ ge: 0, le: 10 }),
  duration_min: num({ ge: 1, le: 600 }),
  notes: optional(str({ max: 2000 })),
});
