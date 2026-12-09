"""Turns the current model state into a concrete session prescription.

Pure function: ``build_prescription(ctx) -> dict``. The output is stored with
the workout (so the data set always contains *what was prescribed* next to
*what was done* - important for later analysis of the algorithm itself).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from . import catalog as C
from .adaptation import READINESS_ADJUST, target_rir
from .strength import choose_variation, hold_prescription, load_for, round_to

MAIN_REST_S, ACC_REST_S, BW_REST_S = 180, 90, 75


@dataclass
class PlanContext:
    workout_type: str
    week: int = 1
    deload: bool = False
    readiness: str = "green"
    slot_choices: dict[str, str] = field(default_factory=C.default_slot_choices)
    volume_adj: dict[str, int] = field(default_factory=dict)
    e1rm: dict[str, float] = field(default_factory=dict)
    bw_capacity: dict[str, float] = field(default_factory=dict)
    bw_current: dict[str, str] = field(default_factory=dict)
    hold: dict[str, tuple[float | None, int]] = field(default_factory=dict)
    bodyweight_kg: float = 80.0
    equipment: dict = field(default_factory=lambda: {"door": True, "table": False})
    low_impact: bool = True
    hiit_level: int = 0
    zone2_min: int = 30
    cardio_test: str = "cooper"


def _sets_for(base: int, role: str, group: str, ctx: PlanContext) -> int:
    if ctx.deload:
        return max(1, math.ceil(base / 2))
    adj = READINESS_ADJUST[ctx.readiness]
    n = base + ctx.volume_adj.get(group, 0)
    n += adj.set_delta_main if role == "main" else adj.set_delta_accessory
    return max(1, n)


def _rir(role: str, ctx: PlanContext) -> int:
    base = target_rir(ctx.week, role, ctx.deload)
    return min(4, base + READINESS_ADJUST[ctx.readiness].rir_delta)


def _warmups(work_load: float, increment: float) -> list[dict]:
    if work_load <= 0:
        return []
    scheme = [(0.5, 8), (0.7, 4), (0.85, 2)] if work_load >= 40 else [(0.5, 8), (0.75, 4)]
    return [{"type": "warmup", "load": round_to(work_load * p, increment), "reps": r, "rir": None}
            for p, r in scheme]


def _loaded_block(slot: C.Slot, ctx: PlanContext, *, test: bool) -> dict:
    ex_id = ctx.slot_choices.get(slot.id, slot.options[0])
    if ex_id not in slot.options:
        ex_id = slot.options[0]
    ex = C.EXERCISES[ex_id]
    e1rm = ctx.e1rm.get(ex_id)
    rir = _rir(slot.role, ctx)
    target_reps = slot.rep_min + (slot.rep_max - slot.rep_min) // 2
    block = {
        "key": slot.id, "exercise_id": ex_id, "name": ex.name, "kind": "loaded",
        "label": slot.label, "role": slot.role, "group": slot.group, "cues": list(ex.cues),
        "increment_kg": ex.increment_kg, "per_hand": ex.per_hand,
        "rep_min": slot.rep_min, "rep_max": slot.rep_max, "target_rir": rir,
        "rest_s": MAIN_REST_S if slot.role == "main" else ACC_REST_S,
        "calibrate": e1rm is None, "test": False, "sets": [],
    }
    if test and e1rm:
        load = round_to(load_for(e1rm, 5, 0), ex.increment_kg)
        block.update(test=True, target_rir=0, rest_s=MAIN_REST_S)
        block["sets"] = _warmups(load, ex.increment_kg) + [
            {"type": "test", "load": load, "reps": None, "rir": 0}]
        return block
    n = _sets_for(slot.sets, slot.role, slot.group, ctx)
    load = round_to(load_for(e1rm, target_reps, rir), ex.increment_kg) if e1rm else None
    if load and slot.role == "main":
        block["sets"].extend(_warmups(load, ex.increment_kg))
    block["sets"].extend({"type": "work", "load": load, "reps": target_reps, "rir": rir} for _ in range(n))
    return block


def _ladder(family: str, ctx: PlanContext) -> list[tuple[str, float]]:
    out = []
    for eid in C.FAMILIES[family]:
        ex = C.EXERCISES[eid]
        if C.available(ex, ctx.equipment, ctx.low_impact) and ex.bw_factor is not None:
            out.append((eid, ex.bw_factor))
    return out


def _bw_block(fs: C.FamilySlot, ctx: PlanContext, *, test: bool) -> dict:
    if fs.family == "core":
        return _hold_block(fs, ctx, test=test)
    ladder = _ladder(fs.family, ctx)
    rir = _rir("bodyweight", ctx)
    cap = ctx.bw_capacity.get(fs.family)
    current = ctx.bw_current.get(fs.family)
    if cap is None:
        # Calibration: start from a conservative default variation.
        default = {"push": "pushup_knee", "squat": "split_squat", "hinge": "hip_thrust_sofa",
                   "pull": "door_towel_row"}.get(fs.family)
        ids = [e for e, _ in ladder]
        eid = current if current in ids else (default if default in ids else ids[0])
        target, pred = 10, None
    else:
        ch = choose_variation(cap, ctx.bodyweight_kg, ladder, current, rir, fs.rep_min, fs.rep_max)
        eid, target, pred = ch.exercise_id, ch.target_reps, ch.predicted_rtf
    ex = C.EXERCISES[eid]
    block = {
        "key": f"home_{fs.family}", "exercise_id": eid, "name": ex.name, "kind": "bodyweight",
        "family": fs.family, "label": C.FAMILY_NAMES[fs.family], "group": fs.group, "role": "bodyweight",
        "cues": list(ex.cues), "needs": ex.needs, "superset": fs.superset,
        "rep_min": fs.rep_min, "rep_max": fs.rep_max, "target_rir": rir, "rest_s": BW_REST_S,
        "calibrate": cap is None, "predicted_rtf": pred, "test": test,
        "ladder": [e for e, _ in ladder], "sets": [],
    }
    if test:
        block.update(target_rir=0, superset=None, rest_s=180)
        block["sets"] = [{"type": "test", "load": None, "reps": None, "rir": 0}]
        return block
    n = _sets_for(fs.sets, "accessory", fs.group, ctx)
    block["sets"] = [{"type": "work", "load": None, "reps": target, "rir": rir} for _ in range(n)]
    return block


def _hold_block(fs: C.FamilySlot, ctx: PlanContext, *, test: bool) -> dict:
    ids = C.FAMILIES["core"]
    cap, level = ctx.hold.get("core", (None, 1))
    level, secs, cap = hold_prescription(cap, level, len(ids))
    ex = C.EXERCISES[ids[level]]
    block = {
        "key": "home_core", "exercise_id": ex.id, "name": ex.name, "kind": "hold", "family": "core",
        "label": C.FAMILY_NAMES["core"], "group": "core", "role": "bodyweight", "cues": list(ex.cues),
        "superset": None, "rest_s": 45, "calibrate": ctx.hold.get("core") is None, "test": test,
        "ladder": ids, "sets": [],
    }
    if test:
        block["sets"] = [{"type": "test", "seconds": None}]
    else:
        n = _sets_for(fs.sets, "accessory", fs.group, ctx)
        block["sets"] = [{"type": "work", "seconds": secs} for _ in range(n)]
    return block


def _hiit_block(ctx: PlanContext) -> dict:
    lvl = max(0, min(ctx.hiit_level, len(C.HIIT_LEVELS) - 1))
    rounds, work, rest = C.HIIT_LEVELS[lvl]
    factor = 0.5 if ctx.deload else READINESS_ADJUST[ctx.readiness].volume_factor
    rounds = max(4, round(rounds * factor))
    moves = [m for m, impact in C.HIIT_MOVES if not (ctx.low_impact and impact)]
    off = (ctx.week * 2) % len(moves)
    moves = (moves[off:] + moves[:off])[:4]
    return {
        "key": "hiit", "kind": "interval", "name": "Intervalle", "level": lvl,
        "interval": {"rounds": rounds, "work_s": work, "rest_s": rest, "warmup_s": 300,
                     "cooldown_s": 180, "moves": moves},
        "target_session_rpe": "7–8",
        "cues": ["Arbeitsphasen hart (≈ 8/10), aber sauber", "Pausen aktiv: gehen, locker atmen"],
        "sets": [{"type": "interval"}],
    }


def _zone2_block(ctx: PlanContext, minutes: int | None = None) -> dict:
    m = minutes or ctx.zone2_min
    if ctx.deload:
        m = max(20, round(m * 0.7))
    else:
        m = max(20, round(m * READINESS_ADJUST[ctx.readiness].volume_factor))
    return {
        "key": "zone2", "kind": "steady", "name": "Lockere Ausdauer",
        "steady": {"minutes": m, "options": ["Zügiges Gehen (gern mit Kinderwagen/Familie)",
                                             "Lockeres Joggen", "Radfahren"]},
        "target_session_rpe": "3–4",
        "cues": ["Sprechtest: ganze Sätze müssen möglich sein", "Nasenatmung als Faustregel"],
        "sets": [{"type": "steady"}],
    }


def build_prescription(ctx: PlanContext) -> dict:
    t = ctx.workout_type
    notes: list[str] = []
    blocks: list[dict] = []
    if ctx.readiness == "yellow":
        notes.append("Bereitschaft gelb: etwas mehr Reserve (RIR +1), weniger Zusatzsätze.")
    elif ctx.readiness == "red":
        notes.append("Bereitschaft rot: stark reduziert. Erwäge stattdessen eine Erholungseinheit.")
    if ctx.deload:
        notes.append("Test- & Entlastungswoche: halbes Volumen, viel Reserve.")

    if t in ("gym_a", "gym_b", "bench_gym_a", "bench_gym_b"):
        session = t.replace("bench_", "")
        test = t.startswith("bench_")
        for slot in C.GYM_SESSIONS[session]:
            blocks.append(_loaded_block(slot, ctx, test=test and slot.test))
        if any(b["calibrate"] for b in blocks):
            notes.append("Kalibrierung: Wähle bei markierten Übungen ein Gewicht, das du ca. "
                         "im Zielbereich schaffst. Nach dem ersten Satz rechnet die App für dich.")
        if test:
            notes.append("Testsätze: nach dem Aufwärmen so viele saubere Wiederholungen wie möglich. "
                         "Stoppe, wenn die nächste nicht mehr technisch sauber wäre.")
    elif t in ("home_strength", "bench_home"):
        test = t == "bench_home"
        for fs in C.HOME_STRENGTH:
            blocks.append(_bw_block(fs, ctx, test=test))
        if test:
            notes.append("Max-Test: je Übung ein Satz bis zum technischen Versagen, 3 min Pause.")
        else:
            notes.append("Supersätze: A1/A2 und B1/B2 abwechselnd – spart Zeit ohne Effektverlust.")
    elif t == "hiit":
        blocks.append(_hiit_block(ctx))
    elif t == "zone2":
        blocks.append(_zone2_block(ctx))
    elif t == "recovery":
        blocks.append(_zone2_block(ctx, minutes=25))
        blocks.append({"key": "mobility", "kind": "mobility", "name": "Mobility",
                       "items": C.MOBILITY_ROUTINE, "sets": [{"type": "done"}]})
    elif t == "bench_cardio":
        proto = ctx.cardio_test
        blocks.append({
            "key": "cardio_test", "kind": "cardio_test", "name": "Ausdauertest", "protocol": proto,
            "cues": (["12 Minuten so weit wie möglich laufen/gehen, gleichmäßiges Tempo",
                      "Flache Strecke, Distanz per Handy-GPS messen"] if proto == "cooper" else
                     ["2 km so schnell wie möglich GEHEN (nicht laufen)",
                      "Zeit und Puls direkt am Ende notieren (Pulsuhr oder 15 s zählen × 4)"]),
            "sets": [{"type": "test"}],
        })
        notes.append("Vorher 5–10 min locker aufwärmen. Bei Brustschmerz, Schwindel o. Ä. sofort abbrechen.")
    else:
        raise ValueError(f"unknown workout type {t}")

    return {"type": t, "title": C.WORKOUT_TYPES[t], "week": ctx.week, "deload": ctx.deload,
            "readiness": ctx.readiness, "notes": notes, "blocks": blocks}
