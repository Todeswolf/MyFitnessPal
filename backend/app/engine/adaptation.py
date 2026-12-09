"""Readiness, body-weight trend, conditioning progression and the
mesocycle / benchmark decision logic. Pure functions only.
"""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass
from datetime import date

# --------------------------------------------------------------------------
# Readiness (subjective wellness; Saw, Main & Gastin 2016)
# --------------------------------------------------------------------------


@dataclass
class Readiness:
    sleep_quality: int  # 1 (bad) .. 5 (great)
    energy: int         # 1 .. 5
    soreness: int       # 1 (none) .. 5 (very sore)
    stress: int         # 1 (none) .. 5 (very high)
    sleep_hours: float | None = None


def readiness_composite(r: Readiness) -> float:
    """1..5, higher = better recovered."""
    return (r.sleep_quality + r.energy + (6 - r.soreness) + (6 - r.stress)) / 4.0


def readiness_class(today: float, history: list[float], sleep_hours: float | None = None) -> tuple[str, float | None]:
    """Classify today's composite as green / yellow / red.

    With >= 7 prior entries the classification is *personal* (z-score against
    the last 28 entries), otherwise absolute thresholds are used.
    Returns (class, z or None).
    """
    z: float | None = None
    hist = history[-28:]
    if len(hist) >= 7:
        mu = statistics.fmean(hist)
        sd = max(statistics.pstdev(hist), 0.35)  # floor: Likert data is coarse
        z = (today - mu) / sd
        cls = "green" if z >= -0.75 else ("yellow" if z >= -1.75 else "red")
    else:
        cls = "green" if today >= 3.0 else ("yellow" if today >= 2.25 else "red")
    if sleep_hours is not None and sleep_hours < 5 and cls == "green":
        cls = "yellow"
    return cls, (round(z, 2) if z is not None else None)


@dataclass(frozen=True)
class ReadinessAdjust:
    rir_delta: int
    set_delta_main: int
    set_delta_accessory: int
    volume_factor: float  # conditioning
    suggest_recovery: bool


READINESS_ADJUST = {
    "green": ReadinessAdjust(0, 0, 0, 1.0, False),
    "yellow": ReadinessAdjust(1, 0, -1, 0.8, False),
    "red": ReadinessAdjust(2, -1, -1, 0.6, True),
}

# --------------------------------------------------------------------------
# Body-weight trend: exponentially smoothed moving average (Walker, "The
# Hacker's Diet"), gap-aware, plus a least-squares slope of the trend.
# --------------------------------------------------------------------------


def weight_trend(points: list[tuple[date, float]], alpha: float = 0.1) -> list[tuple[date, float]]:
    pts = sorted(points)
    out: list[tuple[date, float]] = []
    trend: float | None = None
    last: date | None = None
    for d, w in pts:
        if trend is None:
            trend = w
        else:
            gap = max(1, (d - last).days) if last else 1
            a = 1 - (1 - alpha) ** gap
            trend = trend + a * (w - trend)
        last = d
        out.append((d, round(trend, 2)))
    return out


def slope_per_week(points: list[tuple[date, float]]) -> float | None:
    if len(points) < 3:
        return None
    x0 = points[0][0]
    xs = [(d - x0).days for d, _ in points]
    ys = [v for _, v in points]
    if max(xs) - min(xs) < 6:
        return None
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    den = sum((x - mx) ** 2 for x in xs)
    if den == 0:
        return None
    return 7 * sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True)) / den


def relative_slope_per_week(points: list[tuple[date, float]]) -> float | None:
    """Slope relative to the mean of the window (fraction / week)."""
    s = slope_per_week(points)
    if s is None:
        return None
    mean = statistics.fmean(v for _, v in points)
    return s / mean if mean else None


# --------------------------------------------------------------------------
# Conditioning progression driven by session RPE (Foster 2001).
# --------------------------------------------------------------------------


def hiit_next_level(level: int, n_levels: int, session_rpe: float, completed: bool) -> int:
    if not completed or session_rpe >= 9:
        return max(0, level - 1)
    if session_rpe <= 7:
        return min(n_levels - 1, level + 1)
    return level


def zone2_next_minutes(minutes: int, session_rpe: float, completed: bool, lo: int, hi: int, step: int) -> int:
    if not completed or session_rpe >= 6:
        return max(lo, minutes - step)
    if session_rpe <= 4:
        return min(hi, minutes + step)
    return minutes


# --------------------------------------------------------------------------
# Cardiorespiratory fitness estimates
# --------------------------------------------------------------------------


def vo2max_cooper(distance_m: float) -> float:
    """Cooper 12-min test (Cooper 1968)."""
    return round((distance_m - 504.9) / 44.73, 1)


def vo2max_ukk(time_min: float, hr_end: float, age: int, bmi: float, sex: str) -> float:
    """UKK 2-km walk test (Oja, Laukkanen et al. 1991)."""
    if sex == "f":
        v = 116.2 - 2.98 * time_min - 0.11 * hr_end - 0.14 * age - 0.39 * bmi
    else:
        v = 184.9 - 4.65 * time_min - 0.22 * hr_end - 0.26 * age - 1.05 * bmi
    return round(v, 1)


# --------------------------------------------------------------------------
# Mesocycle: when to benchmark (4-6 weeks) and how to recalibrate volume.
# --------------------------------------------------------------------------

MIN_WEEKS, MAX_WEEKS = 4, 6


@dataclass
class BlockSignals:
    weeks_done: int                 # completed training weeks in this block
    readiness_drop: float | None    # baseline composite - recent composite (positive = worse)
    stagnant_fraction: float | None  # share of tracked capacities not improving
    adherence: float | None         # done / planned sessions in the last 2 weeks


def should_benchmark(sig: BlockSignals) -> tuple[bool, str]:
    """Decide at the end of week 4 / 5 whether to test now.

    * < 4 weeks: never (too short to measure change above noise).
    * >= 6 weeks: always (fatigue accumulates; re-anchor the model).
    * Otherwise: test early if recovery is dropping or progress has stalled;
      at week 5 continue only if *both* look clearly good.
    """
    w = sig.weeks_done
    if w < MIN_WEEKS:
        return False, "Block läuft noch"
    if w >= MAX_WEEKS:
        return True, "Maximale Blocklänge (6 Wochen) erreicht"
    drop = sig.readiness_drop or 0.0
    stag = sig.stagnant_fraction if sig.stagnant_fraction is not None else 0.5
    if drop >= 0.4:
        return True, "Erholung sinkt – Zeit für Test- und Entlastungswoche"
    if w == 4:
        if stag >= 0.5:
            return True, "Fortschritt flacht ab – Test nach 4 Wochen"
        return False, "Du machst noch Fortschritte – Block wird verlängert"
    if stag < 0.34 and drop < 0.2:
        return False, "Weiter starker Fortschritt – letzte Blockwoche"
    return True, "Block nach 5 Wochen abgeschlossen"


def target_rir(week: int, role: str, deload: bool) -> int:
    """RIR ramps from 3 to 1 over the block (main/accessory) - a simple,
    well-tolerated intensification; bodyweight work stays at RIR 2."""
    if deload:
        return 3
    if role == "bodyweight":
        return 3 if week == 1 else 2
    return {1: 3, 2: 2, 3: 2}.get(week, 1)


@dataclass
class GroupResult:
    group: str
    progress: float | None  # relative change, e.g. 0.04 = +4 %
    recovered: bool
    adherence: float | None


PROGRESS_THRESHOLD = 0.02
VOLUME_ADJ_MIN, VOLUME_ADJ_MAX = -1, 2


def recalibrate_volume(current: int, res: GroupResult) -> tuple[int, str]:
    """Adjust weekly sets (per slot) of a muscle group for the next block.

    Individual dose-response varies a lot (Hubal 2005; Damas 2019). Rule set:
    * poor recovery                 -> -1 set
    * low adherence (< 70 %)        -> keep (the dose wasn't delivered)
    * progressed (>= 2 %)           -> keep (it works, don't add fatigue)
    * stalled but well recovered    -> +1 set (seek a higher dose)
    """
    if not res.recovered:
        return max(VOLUME_ADJ_MIN, current - 1), "Erholung unzureichend → Volumen −1 Satz"
    if res.adherence is not None and res.adherence < 0.7:
        return current, "Zu wenige Einheiten absolviert → Volumen unverändert"
    if res.progress is None:
        return current, "Keine Vergleichsdaten → unverändert"
    if res.progress >= PROGRESS_THRESHOLD:
        return current, f"Fortschritt {res.progress * 100:+.1f} % → Volumen beibehalten"
    return min(VOLUME_ADJ_MAX, current + 1), f"Stagnation ({res.progress * 100:+.1f} %) bei guter Erholung → +1 Satz"


def safe_ratio(a: float | None, b: float | None) -> float | None:
    if a is None or b is None or b == 0 or math.isnan(a) or math.isnan(b):
        return None
    return a / b - 1.0
