// Strength models: e1RM estimation, a scalar Kalman filter for capacity,
// within-session autoregulation and bodyweight-variation selection.
// All functions are pure; persistence lives in services.ts.

import { pyRound, roundHalfUp } from "./num";

// Reps-to-failure above which Epley becomes unreliable (LeSuer et al. 1997).
// Such sets are still used, but with inflated measurement noise.
export const RELIABLE_RTF = 12;
export const MAX_RTF = 40;

/** Estimated 1RM from a set (Epley) with reps-to-failure = reps + RIR. */
export function epley1rm(load: number, reps: number, rir = 0): number {
  const rtf = Math.max(1, reps + Math.max(0, rir));
  if (rtf <= 1) return load;
  return load * (1 + Math.min(rtf, MAX_RTF) / 30);
}

/** Inverse Epley: load that should allow `reps` with `rir` in reserve. */
export function loadFor(e1rm: number, reps: number, rir: number): number {
  const rtf = Math.max(1, reps + rir);
  if (rtf <= 1) return e1rm;
  return e1rm / (1 + rtf / 30);
}

/** Predicted reps-to-failure at `load` given an e1RM-like capacity. */
export function rtfFor(capacity: number, load: number): number {
  if (load <= 0) return MAX_RTF;
  return Math.max(0, Math.min(MAX_RTF, 30 * (capacity / load - 1)));
}

export function roundTo(x: number, step: number): number {
  if (step <= 0) return roundHalfUp(x * 10) / 10;
  return roundHalfUp(x / step) * step;
}

// ------------------------------------------------------------------ Kalman
export interface Estimate { mean: number; var: number }
export const sd = (e: Estimate) => Math.sqrt(Math.max(e.var, 0));

// Process noise: 1 %/sqrt(day) -> ~5.5 % after a month without data, so the
// filter trusts fresh data again after a break.
export const PROCESS_REL_SD = 0.01;

export function predict(est: Estimate, days: number): Estimate {
  const q = (PROCESS_REL_SD * est.mean) ** 2 * Math.max(0, days);
  return { mean: est.mean, var: est.var + q };
}

/** Relative SD of one e1RM observation: grows with distance from failure
 *  (RIR self-report error; Zourdos 2016, Halperin 2022) and with reps. */
export function measurementRelSd(reps: number, rir: number, o: { bodyweight?: boolean; test?: boolean } = {}): number {
  const base = o.bodyweight ? 0.04 : 0.025;
  let rel = base + 0.015 * Math.max(0, rir) + (o.bodyweight ? 0.004 : 0.006) * Math.max(0, reps - 6);
  if (reps + rir > RELIABLE_RTF) rel *= o.bodyweight ? 1.5 : 2.0;
  if (o.test) rel *= 0.6; // AMRAP to technical failure: RIR is (almost) observed
  return rel;
}

/** One Kalman measurement update. `est=null` initialises from z with a wide prior. */
export function update(est: Estimate | null, z: number, relSd: number): Estimate {
  const r = (relSd * z) ** 2;
  if (est === null) return { mean: z, var: Math.max(r, (0.1 * z) ** 2) };
  const k = est.var / (est.var + r);
  return { mean: est.mean + k * (z - est.mean), var: (1 - k) * est.var };
}

export interface SetObs { load: number; reps: number; rir: number; test: boolean }

/** The most informative set of a session: the maximum per-set e1RM (later
 *  sets are depressed by fatigue), together with that set's noise level. */
export function sessionObservation(sets: SetObs[], bodyweight = false): [number, number] | null {
  let best: [number, number] | null = null;
  for (const s of sets) {
    if (s.load <= 0 || s.reps <= 0) continue;
    const z = epley1rm(s.load, s.reps, s.rir);
    const rel = measurementRelSd(s.reps, s.rir, { bodyweight, test: s.test });
    if (best === null || z > best[0]) best = [z, rel];
  }
  return best;
}

// ---------------------------------------------- within-session autoregulation
export function nextLoad(prevLoad: number, reps: number, rir: number, targetReps: number, targetRir: number, increment: number,
  maxStep = 0.1): number {
  if (prevLoad <= 0 || reps <= 0) return prevLoad;
  const e = epley1rm(prevLoad, reps, rir);
  let raw = loadFor(e, targetReps, targetRir);
  raw = Math.min(Math.max(raw, prevLoad * (1 - maxStep)), prevLoad * (1 + maxStep)); // guard rail: ±10 % per set
  return roundTo(raw, increment);
}

/** Finding the working weight (no estimate yet). "4+" in reserve says only "far too
 *  light", so the next probe set is 20 % heavier (at least one step); otherwise the
 *  e1RM rule applies with a wider guard rail (−20 % … +25 %). */
export function calibrationLoad(prevLoad: number, reps: number, rir: number, targetReps: number, targetRir: number,
  increment: number): number {
  if (prevLoad <= 0 || reps <= 0) return prevLoad;
  if (rir >= 4) return Math.max(roundTo(prevLoad * 1.2, increment), prevLoad + increment);
  const e = epley1rm(prevLoad, reps, rir);
  const raw = Math.min(Math.max(loadFor(e, targetReps, targetRir), prevLoad * 0.8), prevLoad * 1.25);
  return roundTo(raw, increment);
}

export function nextRepsBodyweight(reps: number, rir: number, targetRir: number, repMin: number, repMax: number): number {
  return Math.min(repMax, Math.max(repMin, roundHalfUp(reps + rir - targetRir)));
}

// --------------------------------------------------------- bodyweight ladders
export interface BWChoice { exercise_id: string; predicted_rtf: number; target_reps: number }

/** Hardest variation that still allows `repMin` reps at `targetRir`. Moving
 *  *up* the ladder needs 2 extra reps of headroom (hysteresis against flip-flop). */
export function chooseVariation(capacityKg: number, bodyweightKg: number, ladder: [string, number][],
  currentId: string | null | undefined, targetRir: number, repMin: number, repMax: number): BWChoice {
  const minRtf = repMin + targetRir;
  const idx = ladder.findIndex(([id]) => id === currentId);
  const curIdx = idx >= 0 ? idx : null;
  let chosen = 0;
  ladder.forEach(([, f], i) => {
    const rtf = rtfFor(capacityKg, f * bodyweightKg);
    const need = minRtf + (curIdx !== null && i > curIdx ? 2 : 0);
    if (rtf >= need) chosen = i;
  });
  const [eid, f] = ladder[chosen];
  const rtf = rtfFor(capacityKg, f * bodyweightKg);
  const target = Math.trunc(Math.min(repMax, Math.max(repMin, Math.floor(rtf - targetRir))));
  return { exercise_id: eid, predicted_rtf: pyRound(rtf, 1), target_reps: target };
}

// ------------------------------------------------------------ holds (planks)
export const HOLD_LEVEL_UP_S = 75;
export const HOLD_MIN_S = 20, HOLD_MAX_S = 60;

export function holdUpdate(capacityS: number | null, observedMaxS: number, alpha = 0.5): number {
  if (capacityS === null) return observedMaxS;
  return (1 - alpha) * capacityS + alpha * Math.max(observedMaxS, 0);
}

/** Returns [level, target_seconds, capacity] after a possible level-up. */
export function holdPrescription(capacityS: number | null, level: number, nLevels: number): [number, number, number] {
  let cap = capacityS ?? 30;
  if (cap >= HOLD_LEVEL_UP_S && level < nLevels - 1) {
    level += 1;
    cap *= 0.6;
  }
  const target = Math.trunc(Math.min(HOLD_MAX_S, Math.max(HOLD_MIN_S, 5 * pyRound((0.7 * cap) / 5))));
  return [level, target, cap];
}
