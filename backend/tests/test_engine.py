import json
from datetime import date, timedelta
from pathlib import Path

import pytest

from app.engine import adaptation as A
from app.engine import catalog as C
from app.engine import strength as S
from app.engine.planner import PlanContext, build_prescription

FIXTURES = Path(__file__).parent / "fixtures"


# ----------------------------------------------------------------- strength
def test_epley_roundtrip():
    e = S.epley_1rm(100, 5, 2)
    assert e == pytest.approx(100 * (1 + 7 / 30))
    assert S.load_for(e, 5, 2) == pytest.approx(100)
    assert S.rtf_for(e, 100) == pytest.approx(7)


def test_single_rep_to_failure_is_1rm():
    assert S.epley_1rm(120, 1, 0) == 120


@pytest.mark.parametrize("case", json.loads((FIXTURES / "autoreg_cases.json").read_text()))
def test_autoreg_fixture(case):
    fn = {"next_load": S.next_load, "next_reps_bodyweight": S.next_reps_bodyweight}[case["fn"]]
    assert fn(*case["args"]) == pytest.approx(case["expected"])


def test_next_load_is_clamped_to_10_percent():
    assert S.next_load(100, 1, 0, 10, 3, 2.5) == 90
    assert S.next_load(100, 20, 5, 3, 1, 2.5) == 110


def test_kalman_converges_and_shrinks_variance():
    est = None
    for _ in range(10):
        est = S.update(est, 120.0, 0.03)
    assert est.mean == pytest.approx(120, rel=1e-6)
    assert est.sd < 0.02 * 120


def test_kalman_weights_reliable_observation_more():
    prior = S.Estimate(100, 4.0 ** 2)
    precise = S.update(prior, 110, S.measurement_rel_sd(3, 0, test=True))
    noisy = S.update(prior, 110, S.measurement_rel_sd(14, 4))
    assert precise.mean > noisy.mean > 100


def test_predict_inflates_variance_with_time():
    e = S.Estimate(100, 1.0)
    assert S.predict(e, 30).var > S.predict(e, 3).var > e.var


def test_session_observation_uses_least_fatigued_best_set():
    obs = [S.SetObs(80, 8, 2), S.SetObs(80, 6, 2), S.SetObs(80, 5, 1)]
    z, _ = S.session_observation(obs)
    assert z == pytest.approx(S.epley_1rm(80, 8, 2))


def test_choose_variation_picks_hardest_feasible():
    ladder = [(e, C.EXERCISES[e].bw_factor) for e in C.FAMILIES["push"]]
    bw = 90
    # Capacity such that standard push-ups allow ~15 reps to failure.
    cap = 0.64 * bw * (1 + 15 / 30)
    ch = S.choose_variation(cap, bw, ladder, "pushup", 2, 6, 20)
    assert ch.exercise_id == "pushup"
    assert 6 <= ch.target_reps <= 20
    # Much stronger -> harder variation
    strong = S.choose_variation(0.74 * bw * (1 + 14 / 30), bw, ladder, "pushup_decline", 2, 6, 20)
    assert C.EXERCISES[strong.exercise_id].bw_factor >= 0.74


def test_weight_loss_makes_bodyweight_easier():
    ladder = [(e, C.EXERCISES[e].bw_factor) for e in C.FAMILIES["push"]]
    cap = 0.64 * 100 * (1 + 8 / 30)
    heavy = S.choose_variation(cap, 100, ladder, "pushup", 2, 6, 20)
    light = S.choose_variation(cap, 90, ladder, "pushup", 2, 6, 20)
    f = lambda c: C.EXERCISES[c.exercise_id].bw_factor  # noqa: E731
    assert f(light) >= f(heavy)
    assert S.rtf_for(cap, 0.64 * 90) > S.rtf_for(cap, 0.64 * 100)


def test_hysteresis_prevents_flip_flop():
    ladder = [("a", 0.5), ("b", 0.6)]
    bw = 100
    cap = 0.6 * bw * (1 + 8.5 / 30)  # b feasible by 0.5 reps only
    assert S.choose_variation(cap, bw, ladder, "a", 2, 6, 20).exercise_id == "a"
    assert S.choose_variation(cap, bw, ladder, "b", 2, 6, 20).exercise_id == "b"


def test_hold_level_up():
    lvl, secs, cap = S.hold_prescription(80, 1, 5)
    assert lvl == 2 and cap == pytest.approx(48) and 20 <= secs <= 60


# --------------------------------------------------------------- adaptation
def test_readiness_absolute_then_personal():
    good = A.Readiness(4, 4, 2, 2)
    assert A.readiness_class(A.readiness_composite(good), [])[0] == "green"
    bad = A.Readiness(1, 2, 5, 5)
    assert A.readiness_class(A.readiness_composite(bad), [])[0] == "red"
    # A person who normally scores 4.5: a 3.5 is a meaningful drop.
    cls, z = A.readiness_class(3.5, [4.5, 4.25, 4.5, 4.75, 4.5, 4.5, 4.25, 4.5])
    assert cls in ("yellow", "red") and z < 0


def test_short_sleep_caps_green():
    assert A.readiness_class(4.5, [], sleep_hours=4.5)[0] == "yellow"


def test_weight_trend_smooths_and_slopes():
    d0 = date(2026, 1, 1)
    pts = [(d0 + timedelta(days=i), 100 - 0.1 * i + (0.8 if i % 2 else -0.8)) for i in range(28)]
    tr = A.weight_trend(pts)
    assert max(abs(tr[i + 1][1] - tr[i][1]) for i in range(len(tr) - 1)) < 0.3
    slope = A.slope_per_week(pts)
    assert slope == pytest.approx(-0.7, abs=0.15)


def test_should_benchmark_bounds():
    assert A.should_benchmark(A.BlockSignals(3, 1.0, 1.0, 1.0))[0] is False
    assert A.should_benchmark(A.BlockSignals(6, 0, 0, 1))[0] is True
    assert A.should_benchmark(A.BlockSignals(4, 0.0, 0.0, 1))[0] is False
    assert A.should_benchmark(A.BlockSignals(4, 0.0, 0.6, 1))[0] is True
    assert A.should_benchmark(A.BlockSignals(4, 0.5, 0.0, 1))[0] is True
    assert A.should_benchmark(A.BlockSignals(5, 0.0, 0.2, 1))[0] is False
    assert A.should_benchmark(A.BlockSignals(5, 0.0, 0.5, 1))[0] is True


@pytest.mark.parametrize("res,cur,expected", [
    (A.GroupResult("x", 0.05, True, 0.9), 0, 0),
    (A.GroupResult("x", 0.0, True, 0.9), 0, 1),
    (A.GroupResult("x", 0.0, True, 0.9), 2, 2),
    (A.GroupResult("x", 0.0, False, 0.9), 0, -1),
    (A.GroupResult("x", 0.0, True, 0.5), 1, 1),
])
def test_recalibrate_volume(res, cur, expected):
    assert A.recalibrate_volume(cur, res)[0] == expected


def test_conditioning_progressions():
    assert A.hiit_next_level(2, 8, 6, True) == 3
    assert A.hiit_next_level(2, 8, 8, True) == 2
    assert A.hiit_next_level(2, 8, 9.5, True) == 1
    assert A.zone2_next_minutes(30, 3, True, 25, 60, 5) == 35
    assert A.zone2_next_minutes(60, 3, True, 25, 60, 5) == 60


def test_vo2_estimates_plausible():
    assert A.vo2max_cooper(2400) == pytest.approx(42.4, abs=0.1)
    v = A.vo2max_ukk(17.5, 140, 38, 29, "m")
    assert 25 < v < 50


def test_rir_ramp():
    assert [A.target_rir(w, "main", False) for w in (1, 2, 3, 4, 5)] == [3, 2, 2, 1, 1]
    assert A.target_rir(4, "main", True) == 3


# ------------------------------------------------------------------ planner
def test_gym_calibration_without_data():
    p = build_prescription(PlanContext("gym_a"))
    assert all(b["calibrate"] for b in p["blocks"])
    assert all(s["load"] is None for b in p["blocks"] for s in b["sets"])


def test_gym_with_e1rm_has_warmups_and_loads():
    p = build_prescription(PlanContext("gym_a", week=2, e1rm={"back_squat": 120}))
    sq = p["blocks"][0]
    work = [s for s in sq["sets"] if s["type"] == "work"]
    warm = [s for s in sq["sets"] if s["type"] == "warmup"]
    assert len(warm) == 3 and len(work) == 3
    assert work[0]["load"] == pytest.approx(S.round_to(S.load_for(120, 6, 2), 2.5))


def test_readiness_red_reduces_volume_and_raises_rir():
    g = build_prescription(PlanContext("gym_a", e1rm={"back_squat": 120}))
    r = build_prescription(PlanContext("gym_a", e1rm={"back_squat": 120}, readiness="red"))
    gw = [s for s in g["blocks"][0]["sets"] if s["type"] == "work"]
    rw = [s for s in r["blocks"][0]["sets"] if s["type"] == "work"]
    assert len(rw) < len(gw) and rw[0]["rir"] > gw[0]["rir"] and rw[0]["load"] < gw[0]["load"]


def test_volume_adjustment_applies_per_group():
    p = build_prescription(PlanContext("gym_a", volume_adj={"push": 1}))
    by = {b["key"]: len([s for s in b["sets"] if s["type"] == "work"]) for b in p["blocks"]}
    assert by["a_hpush"] == 4 and by["a_squat"] == 3


def test_benchmark_gym_has_amrap_test():
    p = build_prescription(PlanContext("bench_gym_a", e1rm={"back_squat": 120, "bench_press": 90}))
    tests = [b for b in p["blocks"] if b["test"]]
    assert {b["key"] for b in tests} == {"a_squat", "a_hpush"}
    assert tests[0]["sets"][-1]["type"] == "test"


def test_home_strength_respects_equipment_and_impact():
    p = build_prescription(PlanContext("home_strength", equipment={"door": False, "table": False}))
    pull = next(b for b in p["blocks"] if b.get("family") == "pull")
    assert all(C.EXERCISES[e].needs is None for e in pull["ladder"])
    h = build_prescription(PlanContext("hiit", low_impact=True))
    assert "Burpees" not in h["blocks"][0]["interval"]["moves"]


@pytest.mark.parametrize("t", list(C.WORKOUT_TYPES))
def test_every_type_builds(t):
    p = build_prescription(PlanContext(t))
    assert p["blocks"] and p["title"]
