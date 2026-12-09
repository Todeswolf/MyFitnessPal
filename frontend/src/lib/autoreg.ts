// Mirror of backend/app/engine/strength.py (within-session autoregulation).
// Must stay numerically identical: both sides are tested against
// backend/tests/fixtures/autoreg_cases.json.

const MAX_RTF = 40;

export function epley1rm(load: number, reps: number, rir = 0): number {
  const rtf = Math.max(1, reps + Math.max(0, rir));
  if (rtf <= 1) return load;
  return load * (1 + Math.min(rtf, MAX_RTF) / 30);
}

export function loadFor(e1rm: number, reps: number, rir: number): number {
  const rtf = Math.max(1, reps + rir);
  if (rtf <= 1) return e1rm;
  return e1rm / (1 + rtf / 30);
}

export function roundTo(x: number, step: number): number {
  if (step <= 0) return Math.round(x * 10) / 10;
  return Math.round(x / step) * step;
}

export function nextLoad(prevLoad: number, reps: number, rir: number, targetReps: number, targetRir: number, increment: number): number {
  if (prevLoad <= 0 || reps <= 0) return prevLoad;
  const e = epley1rm(prevLoad, reps, rir);
  let raw = loadFor(e, targetReps, targetRir);
  raw = Math.min(Math.max(raw, prevLoad * 0.9), prevLoad * 1.1);
  return roundTo(raw, increment);
}

export function nextRepsBodyweight(reps: number, rir: number, targetRir: number, repMin: number, repMax: number): number {
  const rtf = reps + rir;
  return Math.min(repMax, Math.max(repMin, Math.round(rtf - targetRir)));
}
