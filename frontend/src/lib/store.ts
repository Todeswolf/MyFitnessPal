// Persistent state of the workout in progress (survives reloads, app kills
// and offline periods). The server is updated via the outbox.
import type { LoggedSet, Workout } from "./types";

export interface Draft { load?: number | null; reps?: number | null; rir?: number | null; seconds?: number | null; distance_m?: number | null; avg_hr?: number | null; rounds?: number | null }

export interface ActiveWorkout {
  workout: Workout;
  logged: Record<string, LoggedSet>;      // key: `${block}:${index}`
  drafts: Record<string, Draft>;          // edited, not yet logged values (incl. autoreg suggestions)
  variation: Record<string, string>;      // block -> chosen exercise_id
  openBlock: string | null;
  restUntil: number | null;
  restTotal: number;
  startedAt: number;
}

const KEY = "mfp.active";

export function loadActive(): ActiveWorkout | null {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}

export function saveActive(a: ActiveWorkout | null) {
  if (a) localStorage.setItem(KEY, JSON.stringify(a));
  else localStorage.removeItem(KEY);
}

export function fromServer(w: Workout): ActiveWorkout {
  const logged: Record<string, LoggedSet> = {};
  for (const s of w.sets) logged[`${s.block_key}:${s.set_index}`] = s;
  const variation: Record<string, string> = {};
  for (const s of w.sets) variation[s.block_key] = s.exercise_id;
  return {
    workout: w, logged, drafts: {}, variation,
    openBlock: w.prescription.blocks[0]?.key ?? null,
    restUntil: null, restTotal: 0, startedAt: Date.parse(w.started_at) || Date.now(),
  };
}
