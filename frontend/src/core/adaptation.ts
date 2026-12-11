// Readiness, body-weight trend, conditioning progression and the
// mesocycle / benchmark decision logic. Pure functions only.

import { diffDays } from "./dates";
import { fmean, pstdev, pyRound, signed1 } from "./num";

// ------------------------------------------------- readiness (Saw et al. 2016)
export type RClass = "green" | "yellow" | "red";

export interface Readiness {
  sleep_quality: number; // 1 (bad) .. 5 (great)
  energy: number;        // 1 .. 5
  soreness: number;      // 1 (none) .. 5 (very sore)
  stress: number;        // 1 (none) .. 5 (very high)
  sleep_hours?: number | null;
}

/** 1..5, higher = better recovered. */
export const readinessComposite = (r: Readiness): number =>
  (r.sleep_quality + r.energy + (6 - r.soreness) + (6 - r.stress)) / 4;

/** Green/yellow/red. With >= 7 prior entries the classification is personal
 *  (z-score vs. the last 28 entries), otherwise absolute thresholds. */
export function readinessClass(today: number, history: number[], sleepHours: number | null = null): [RClass, number | null] {
  let z: number | null = null;
  let cls: RClass;
  const hist = history.slice(-28);
  if (hist.length >= 7) {
    const mu = fmean(hist);
    const sd = Math.max(pstdev(hist), 0.35); // floor: Likert data is coarse
    z = (today - mu) / sd;
    cls = z >= -0.75 ? "green" : z >= -1.75 ? "yellow" : "red";
  } else {
    cls = today >= 3.0 ? "green" : today >= 2.25 ? "yellow" : "red";
  }
  if (sleepHours !== null && sleepHours < 5 && cls === "green") cls = "yellow";
  return [cls, z !== null ? pyRound(z, 2) : null];
}

export interface ReadinessAdjust { rir_delta: number; set_delta_main: number; set_delta_accessory: number; volume_factor: number; suggest_recovery: boolean }

export const READINESS_ADJUST: Record<RClass, ReadinessAdjust> = {
  green: { rir_delta: 0, set_delta_main: 0, set_delta_accessory: 0, volume_factor: 1.0, suggest_recovery: false },
  yellow: { rir_delta: 1, set_delta_main: 0, set_delta_accessory: -1, volume_factor: 0.8, suggest_recovery: false },
  red: { rir_delta: 2, set_delta_main: -1, set_delta_accessory: -1, volume_factor: 0.6, suggest_recovery: true },
};

// ------------------------------- body-weight trend (Walker, "The Hacker's Diet")
export type Point = [string, number];

/** Gap-aware exponentially smoothed moving average. */
export function weightTrend(points: Point[], alpha = 0.1): Point[] {
  const pts = [...points].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  const out: Point[] = [];
  let trend: number | null = null;
  let last: string | null = null;
  for (const [d, w] of pts) {
    if (trend === null) trend = w;
    else {
      const gap = last ? Math.max(1, diffDays(d, last)) : 1;
      const a = 1 - (1 - alpha) ** gap;
      trend = trend + a * (w - trend);
    }
    last = d;
    out.push([d, pyRound(trend, 2)]);
  }
  return out;
}

/** Least-squares slope in units per week (null if < 3 points or < 6 days span). */
export function slopePerWeek(points: Point[]): number | null {
  if (points.length < 3) return null;
  const x0 = points[0][0];
  const xs = points.map(([d]) => diffDays(d, x0));
  const ys = points.map(([, v]) => v);
  if (Math.max(...xs) - Math.min(...xs) < 6) return null;
  const mx = fmean(xs), my = fmean(ys);
  let den = 0, num = 0;
  xs.forEach((x, i) => { den += (x - mx) ** 2; num += (x - mx) * (ys[i] - my); });
  if (den === 0) return null;
  return (7 * num) / den;
}

// --------------------------- conditioning progression via session RPE (Foster 2001)
export function hiitNextLevel(level: number, nLevels: number, sessionRpe: number, completed: boolean): number {
  if (!completed || sessionRpe >= 9) return Math.max(0, level - 1);
  if (sessionRpe <= 7) return Math.min(nLevels - 1, level + 1);
  return level;
}

export function zone2NextMinutes(minutes: number, sessionRpe: number, completed: boolean, lo: number, hi: number, step: number): number {
  if (!completed || sessionRpe >= 6) return Math.max(lo, minutes - step);
  if (sessionRpe <= 4) return Math.min(hi, minutes + step);
  return minutes;
}

// ------------------------------------------------ cardiorespiratory fitness
/** Cooper 12-min test (Cooper 1968). */
export const vo2maxCooper = (distanceM: number): number => pyRound((distanceM - 504.9) / 44.73, 1);

/** UKK 2-km walk test (Oja, Laukkanen et al. 1991). */
export function vo2maxUkk(timeMin: number, hrEnd: number, age: number, bmi: number, sex: string): number {
  const v = sex === "f"
    ? 116.2 - 2.98 * timeMin - 0.11 * hrEnd - 0.14 * age - 0.39 * bmi
    : 184.9 - 4.65 * timeMin - 0.22 * hrEnd - 0.26 * age - 1.05 * bmi;
  return pyRound(v, 1);
}

// ------------------------- mesocycle: when to benchmark, how to recalibrate
export const MIN_WEEKS = 4, MAX_WEEKS = 6;

export interface BlockSignals {
  weeks_done: number;               // completed training weeks in this block
  readiness_drop: number | null;    // baseline composite - recent composite (positive = worse)
  stagnant_fraction: number | null; // share of tracked capacities not improving
  adherence: number | null;         // done / planned sessions in the last 2 weeks
}

/** Decide at the end of week 4/5 whether to test now. Always returns a reason. */
export function shouldBenchmark(sig: BlockSignals): [boolean, string] {
  const w = sig.weeks_done;
  if (w < MIN_WEEKS) return [false, "Block läuft noch"];
  if (w >= MAX_WEEKS) return [true, "Maximale Blocklänge (6 Wochen) erreicht"];
  const drop = sig.readiness_drop ?? 0;
  const stag = sig.stagnant_fraction ?? 0.5;
  if (drop >= 0.4) return [true, "Erholung sinkt – Zeit für Test- und Entlastungswoche"];
  if (w === 4) {
    if (stag >= 0.5) return [true, "Fortschritt flacht ab – Test nach 4 Wochen"];
    return [false, "Du machst noch Fortschritte – Block wird verlängert"];
  }
  if (stag < 0.34 && drop < 0.2) return [false, "Weiter starker Fortschritt – letzte Blockwoche"];
  return [true, "Block nach 5 Wochen abgeschlossen"];
}

/** RIR ramps 3 -> 1 over the block; bodyweight work stays at RIR 2. */
export function targetRir(week: number, role: string, deload: boolean): number {
  if (deload) return 3;
  if (role === "bodyweight") return week === 1 ? 3 : 2;
  return ({ 1: 3, 2: 2, 3: 2 } as Record<number, number>)[week] ?? 1;
}

/** "Rekomposition" phases: weeks 1–4 of the programme learn technique with 2–3 reps
 *  in reserve; from week 5 on 1–2 in reserve. Within a block the first week is easier. */
export function phasedRir(programWeek: number, week: number, role: string, deload: boolean): number {
  if (deload) return 3;
  if (programWeek <= 4) return week === 1 ? 3 : 2;
  if (role === "bodyweight") return 2;
  return week === 1 ? 2 : 1;
}

export interface GroupResult { group: string; progress: number | null; recovered: boolean; adherence: number | null }

export const PROGRESS_THRESHOLD = 0.02;
export const VOLUME_ADJ_MIN = -1, VOLUME_ADJ_MAX = 2;

/** Adjust weekly sets per slot of a muscle group for the next block.
 *  Individual dose-response varies a lot (Hubal et al. 2005). */
export function recalibrateVolume(current: number, res: GroupResult): [number, string] {
  if (!res.recovered) return [Math.max(VOLUME_ADJ_MIN, current - 1), "Erholung unzureichend → Volumen −1 Satz"];
  if (res.adherence !== null && res.adherence < 0.7) return [current, "Zu wenige Einheiten absolviert → Volumen unverändert"];
  if (res.progress === null) return [current, "Keine Vergleichsdaten → unverändert"];
  if (res.progress >= PROGRESS_THRESHOLD) return [current, `Fortschritt ${signed1(res.progress * 100)} % → Volumen beibehalten`];
  return [Math.min(VOLUME_ADJ_MAX, current + 1), `Stagnation (${signed1(res.progress * 100)} %) bei guter Erholung → +1 Satz`];
}

export function safeRatio(a: number | null, b: number | null): number | null {
  if (a === null || b === null || b === 0 || Number.isNaN(a) || Number.isNaN(b)) return null;
  return a / b - 1;
}
