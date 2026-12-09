"""Strength models: e1RM estimation, a scalar Kalman filter for capacity,
within-session autoregulation and bodyweight-variation selection.

All functions are pure; persistence lives in app/services.py.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

# Reps-to-failure above which Epley becomes unreliable (LeSuer et al. 1997;
# prediction equations degrade beyond ~10-12 reps). We still use such sets but
# inflate their measurement noise.
RELIABLE_RTF = 12
MAX_RTF = 40


def epley_1rm(load: float, reps: int, rir: float = 0.0) -> float:
    """Estimated 1RM from a set using Epley with reps-to-failure = reps + RIR."""
    rtf = max(1.0, reps + max(0.0, rir))
    if rtf <= 1.0:
        return load
    return load * (1.0 + min(rtf, MAX_RTF) / 30.0)


def load_for(e1rm: float, reps: int, rir: float) -> float:
    """Inverse Epley: load that should allow ``reps`` with ``rir`` in reserve."""
    rtf = max(1.0, reps + rir)
    if rtf <= 1.0:
        return e1rm
    return e1rm / (1.0 + rtf / 30.0)


def rtf_for(capacity: float, load: float) -> float:
    """Predicted reps-to-failure at ``load`` given an e1RM-like capacity."""
    if load <= 0:
        return MAX_RTF
    return max(0.0, min(MAX_RTF, 30.0 * (capacity / load - 1.0)))


def round_half_up(x: float) -> int:
    """Same semantics as JS Math.round (Python's round() is banker's rounding)."""
    return math.floor(x + 0.5)


def round_to(x: float, step: float) -> float:
    if step <= 0:
        return round_half_up(x * 10) / 10
    return round_half_up(x / step) * step


# --------------------------------------------------------------------------
# Kalman filter
# --------------------------------------------------------------------------
@dataclass
class Estimate:
    mean: float
    var: float

    @property
    def sd(self) -> float:
        return math.sqrt(max(self.var, 0.0))


# Process noise: relative SD per sqrt(day). 1 %/sqrt(day) -> ~5.5 % after
# a month without data, i.e. the filter trusts fresh data again after breaks.
PROCESS_REL_SD = 0.01


def predict(est: Estimate, days: float) -> Estimate:
    days = max(0.0, days)
    q = (PROCESS_REL_SD * est.mean) ** 2 * days
    return Estimate(est.mean, est.var + q)


def measurement_rel_sd(reps: int, rir: float, *, bodyweight: bool = False, test: bool = False) -> float:
    """Relative SD of a single-set e1RM observation.

    Error grows with distance from failure (RIR self-report error; Zourdos 2016,
    Halperin 2022) and with reps (Epley drift at high reps).
    """
    base = 0.04 if bodyweight else 0.025
    rel = base + 0.015 * max(0.0, rir) + (0.004 if bodyweight else 0.006) * max(0, reps - 6)
    if reps + rir > RELIABLE_RTF:
        rel *= 1.5 if bodyweight else 2.0
    if test:
        rel *= 0.6  # AMRAP to technical failure: RIR is (almost) observed, not guessed
    return rel


def update(est: Estimate | None, z: float, rel_sd: float) -> Estimate:
    """One Kalman measurement update. ``est=None`` initialises from ``z``."""
    r = (rel_sd * z) ** 2
    if est is None:
        # Wide prior around the first observation.
        return Estimate(z, max(r, (0.10 * z) ** 2))
    k = est.var / (est.var + r)
    return Estimate(est.mean + k * (z - est.mean), (1.0 - k) * est.var)


@dataclass
class SetObs:
    load: float
    reps: int
    rir: float
    test: bool = False


def session_observation(sets: list[SetObs], *, bodyweight: bool = False) -> tuple[float, float] | None:
    """Pick the most informative set of a session for one exercise.

    Later sets are depressed by fatigue, so the session maximum of the per-set
    e1RM is used, together with that set's noise level.
    """
    best: tuple[float, float] | None = None
    for s in sets:
        if s.load <= 0 or s.reps <= 0:
            continue
        z = epley_1rm(s.load, s.reps, s.rir)
        rel = measurement_rel_sd(s.reps, s.rir, bodyweight=bodyweight, test=s.test)
        if best is None or z > best[0]:
            best = (z, rel)
    return best


# --------------------------------------------------------------------------
# Within-session autoregulation (mirrored in frontend/src/lib/autoreg.ts;
# both are tested against tests/fixtures/autoreg_cases.json).
# --------------------------------------------------------------------------
def next_load(prev_load: float, reps: int, rir: float, target_reps: int, target_rir: float,
              increment: float) -> float:
    if prev_load <= 0 or reps <= 0:
        return prev_load
    e = epley_1rm(prev_load, reps, rir)
    raw = load_for(e, target_reps, target_rir)
    raw = min(max(raw, prev_load * 0.9), prev_load * 1.1)
    return round_to(raw, increment)


def next_reps_bodyweight(reps: int, rir: float, target_rir: float, rep_min: int, rep_max: int) -> int:
    rtf = reps + rir
    return int(min(rep_max, max(rep_min, round_half_up(rtf - target_rir))))


# --------------------------------------------------------------------------
# Bodyweight ladders
# --------------------------------------------------------------------------
@dataclass
class BWChoice:
    exercise_id: str
    predicted_rtf: float
    target_reps: int


def choose_variation(capacity_kg: float, bodyweight_kg: float, ladder: list[tuple[str, float]],
                     current_id: str | None, target_rir: float, rep_min: int, rep_max: int) -> BWChoice:
    """Choose the hardest variation that still allows ``rep_min`` reps at ``target_rir``.

    ``ladder`` is [(exercise_id, bw_factor)] ordered easy -> hard. Moving *up*
    the ladder needs 2 extra reps of headroom (hysteresis) so noise does not
    make the plan flip-flop between variations.
    """
    min_rtf = rep_min + target_rir
    cur_idx = next((i for i, (eid, _) in enumerate(ladder) if eid == current_id), None)
    chosen = 0
    for i, (_, f) in enumerate(ladder):
        rtf = rtf_for(capacity_kg, f * bodyweight_kg)
        need = min_rtf + (2 if cur_idx is not None and i > cur_idx else 0)
        if rtf >= need:
            chosen = i
    eid, f = ladder[chosen]
    rtf = rtf_for(capacity_kg, f * bodyweight_kg)
    target = int(min(rep_max, max(rep_min, math.floor(rtf - target_rir))))
    return BWChoice(eid, round(rtf, 1), target)


# --------------------------------------------------------------------------
# Holds (planks): simple rule-based model, seconds.
# --------------------------------------------------------------------------
HOLD_LEVEL_UP_S = 75
HOLD_MIN_S, HOLD_MAX_S = 20, 60


def hold_update(capacity_s: float | None, observed_max_s: float, alpha: float = 0.5) -> float:
    if capacity_s is None:
        return observed_max_s
    return (1 - alpha) * capacity_s + alpha * max(observed_max_s, 0)


def hold_prescription(capacity_s: float | None, level: int, n_levels: int) -> tuple[int, int, float]:
    """Returns (level, target_seconds, capacity) after a possible level-up."""
    cap = capacity_s if capacity_s is not None else 30.0
    if cap >= HOLD_LEVEL_UP_S and level < n_levels - 1:
        level += 1
        cap *= 0.6
    target = int(min(HOLD_MAX_S, max(HOLD_MIN_S, 5 * round(0.7 * cap / 5))))
    return level, target, cap
