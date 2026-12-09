"""Generate the golden reference scenario for the TypeScript port.

The app used to run its training logic in Python (branch ``server-version``,
folder ``backend/``). This script simulates a virtual athlete training for
~16 weeks through the *Python* services and records every call with its exact
inputs and outputs. ``frontend/src/core/scenario.test.ts`` replays the same
calls against the TypeScript implementation and requires identical results.

Usage (from a checkout of the ``server-version`` branch)::

    cd backend && python ../tools/make_reference_scenario.py ../frontend/src/core/fixtures/scenario.json
"""

from __future__ import annotations

import json
import random
import sqlite3
import sys
import tempfile
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))

from app import db, security  # noqa: E402
from app import services as svc  # noqa: E402
from app.engine import catalog as C  # noqa: E402
from app.engine import strength as S  # noqa: E402

START = date(2026, 1, 5)  # a Monday
DAYS = 16 * 7

rng = random.Random(42)
ops: list[dict] = []
clock = {"t": datetime(2026, 1, 5, 12, 0, 0, tzinfo=UTC)}
ids = {"n": 0}


def fake_now() -> datetime:
    return clock["t"]


def next_uuid() -> uuid.UUID:
    ids["n"] += 1
    return uuid.UUID(int=ids["n"], version=4)


security.utcnow = fake_now
svc.utcnow = fake_now
svc.uuid.uuid4 = next_uuid


def jsonable(x):
    return json.loads(json.dumps(x, default=lambda o: dict(o) if isinstance(o, sqlite3.Row) else str(o)))


def call(conn, op: str, today: date, args: dict, fn):
    clock["t"] = datetime.combine(today, datetime.min.time(), UTC).replace(hour=12) + timedelta(seconds=len(ops))
    now = svc.iso(clock["t"])
    try:
        conn.execute("BEGIN IMMEDIATE")
        out = fn()
        conn.execute("COMMIT")
        rec = {"ok": jsonable(out)}
    except (svc.NotFound, svc.Conflict, ValueError) as e:
        conn.execute("ROLLBACK")
        status = 404 if isinstance(e, svc.NotFound) else 409 if isinstance(e, svc.Conflict) else 422
        rec = {"error": status, "message": str(e)}
    ops.append({"op": op, "today": today.isoformat(), "now": now, "args": args, **rec})
    return rec.get("ok")


# --------------------------------------------------------------- the athlete
true_1rm = {"back_squat": 100.0, "bench_press": 80.0, "cable_row": 75.0, "romanian_deadlift": 95.0,
            "pallof_press": 30.0, "trap_bar_deadlift": 130.0, "overhead_press": 50.0, "lat_pulldown": 70.0,
            "db_split_squat": 22.0, "cable_crunch": 45.0, "goblet_squat": 40.0, "leg_press": 180.0,
            "hip_thrust": 120.0}
true_cap = {"push": 75.0, "pull": 55.0, "squat": 85.0, "hinge": 70.0}
weight = [92.0]


def reps_at(one_rm: float, load: float) -> int:
    rtf = S.rtf_for(one_rm, load)
    return max(0, int(rtf + rng.uniform(-1.0, 1.0)))


def simulate_workout(conn, today: date, w: dict) -> None:
    wid = w["id"]
    pres = w["prescription"]
    for b in pres["blocks"]:
        prev_load = None
        for i, s in enumerate(b["sets"]):
            body = {"block_key": b["key"], "set_index": i, "set_type": s["type"]}
            kind = b["kind"]
            if kind == "loaded":
                ex = b["exercise_id"]
                one_rm = true_1rm.get(ex, 60.0)
                load = s.get("load") or prev_load or S.round_to(S.load_for(one_rm, b["rep_min"] + 2, 2),
                                                                b["increment_kg"])
                rtf = reps_at(one_rm, load)
                if s["type"] == "warmup":
                    reps, rir = s["reps"], None
                elif s["type"] == "test":
                    reps, rir = rtf, 0
                else:
                    reps = max(1, min(rtf - int(s.get("rir") or 2), b["rep_max"] + 2))
                    rir = float(max(0, min(5, rtf - reps + rng.choice([-1, 0, 0, 1]))))
                body.update(exercise_id=ex, target_load_kg=s.get("load"), target_reps=s.get("reps"),
                            target_rir=s.get("rir"), load_kg=load, reps=reps, rir=rir)
                if s["type"] != "warmup":
                    prev_load = S.next_load(load, reps, rir or 0, b["rep_min"] + (b["rep_max"] - b["rep_min"]) // 2,
                                            b["target_rir"], b["increment_kg"])
            elif kind == "bodyweight":
                ex = C.EXERCISES[b["exercise_id"]]
                rtf = reps_at(true_cap[b["family"]], ex.bw_factor * weight[0])
                if s["type"] == "test":
                    reps, rir = max(1, rtf), 0.0
                else:
                    reps = max(1, min(rtf - 2, s.get("reps") or 10))
                    rir = float(min(5, max(0, rtf - reps)))
                body.update(exercise_id=ex.id, target_reps=s.get("reps"), target_rir=s.get("rir"), reps=reps, rir=rir)
            elif kind == "hold":
                secs = int(rng.uniform(25, 80)) if s["type"] == "test" else int((s.get("seconds") or 30) + rng.uniform(-5, 10))
                body.update(exercise_id=b["exercise_id"], target_seconds=s.get("seconds"), seconds=secs)
            elif kind == "interval":
                r = b["interval"]["rounds"] - (1 if rng.random() < 0.15 else 0)
                body.update(exercise_id="hiit", rounds=r, seconds=r * (b["interval"]["work_s"] + b["interval"]["rest_s"]))
            elif kind == "steady":
                body.update(exercise_id=b["key"], seconds=int(b["steady"]["minutes"] * 60 * rng.uniform(0.85, 1.05)))
            elif kind == "cardio_test":
                if b["protocol"] == "cooper":
                    body.update(exercise_id="cardio_test", distance_m=float(int(rng.uniform(2000, 2500))), seconds=720)
                else:
                    body.update(exercise_id="cardio_test", seconds=int(rng.uniform(1080, 1260)),
                                avg_hr=int(rng.uniform(125, 150)))
            elif kind == "mobility":
                body.update(exercise_id="mobility")
            set_id = str(next_uuid())
            call(conn, "put_set", today, {"wid": wid, "set_id": set_id, "body": body},
                 lambda: svc.upsert_set(conn, 1, wid, set_id, {**{f: None for f in svc.SET_FIELDS}, **body}))
    if rng.random() < 0.15:
        # Correct an earlier set (idempotent PUT) and delete another.
        first = next((o for o in ops if o["op"] == "put_set" and o["args"]["wid"] == wid), None)
        if first:
            body = {**first["args"]["body"]}
            if body.get("reps"):
                body["reps"] = body["reps"] + 1
            sid = first["args"]["set_id"]
            call(conn, "put_set", today, {"wid": wid, "set_id": sid, "body": body},
                 lambda: svc.upsert_set(conn, 1, wid, sid, {**{f: None for f in svc.SET_FIELDS}, **body}))
            call(conn, "delete_set", today, {"wid": wid, "set_id": sid}, lambda: svc.delete_set(conn, 1, wid, sid))
    rpe = float(rng.choice([4, 5, 6, 6.5, 7, 7.5, 8, 8, 9]))
    dur = float(rng.choice([25, 35, 45, 55, 65]))
    notes = rng.choice([None, "gut", "müde"])
    call(conn, "finish", today, {"wid": wid, "session_rpe": rpe, "duration_min": dur, "notes": notes},
         lambda: svc.finish_workout(conn, 1, wid, rpe, dur, notes, today))


def main(out_path: str) -> None:
    tmp = Path(tempfile.mkdtemp()) / "ref.sqlite3"
    db.migrate(tmp)
    conn = db.connect(tmp)
    conn.execute("INSERT INTO users (id, username, pw_hash, created_at) VALUES (1, 'local', '', ?)",
                 (svc.iso(fake_now()),))
    svc.ensure_profile(conn, 1)

    call(conn, "get_profile", START, {}, lambda: svc.get_profile(conn, 1))
    prof = {"birth_year": 1988, "sex": "m", "height_cm": 182.0, "experience": "beginner", "low_impact": True,
            "cardio_test": "cooper", "equipment": {"door": True, "table": True},
            "parq": {"q1": False, "q2": False}, "onboarded": True}
    call(conn, "put_profile", START, {"body": prof}, lambda: svc.update_profile(conn, 1, prof))
    bad = {"slot_choices": {"a_squat": "bench_press"}}
    call(conn, "put_profile", START, {"body": bad}, lambda: svc.update_profile(conn, 1, bad))

    for i in range(DAYS):
        today = START + timedelta(days=i)
        weight[0] -= 0.05 + rng.uniform(-0.02, 0.02)
        for k in true_1rm:
            true_1rm[k] *= 1.0006
        for k in true_cap:
            true_cap[k] *= 1.0008
        if i == 40:
            ch = {"slot_choices": {"a_squat": "goblet_squat"}, "low_impact": False}
            call(conn, "put_profile", today, {"body": ch}, lambda ch=ch: svc.update_profile(conn, 1, ch))
        if i == 75:
            ch = {"cardio_test": "ukk", "schedule": {**C.DEFAULT_SCHEDULE, "6": "zone2"}}
            call(conn, "put_profile", today, {"body": ch}, lambda ch=ch: svc.update_profile(conn, 1, ch))

        if rng.random() < 0.9:
            low = 30 <= i <= 34 or 85 <= i <= 88
            r = {"sleep_quality": rng.randint(1, 3) if low else rng.randint(3, 5),
                 "energy": rng.randint(1, 3) if low else rng.randint(3, 5),
                 "soreness": rng.randint(1, 4), "stress": rng.randint(1, 4),
                 "sleep_hours": rng.choice([None, 4.5, 6.0, 7.0, 7.5, 8.0]),
                 "resting_hr": rng.choice([None, 58, 62]), "steps": rng.choice([None, 6000, 9500])}
            call(conn, "put_readiness", today, {"day": today.isoformat(), "body": r},
                 lambda r=r, d=today: svc.put_readiness(conn, 1, d, r))
        if rng.random() < 0.7:
            wv = round(weight[0] + rng.uniform(-0.8, 0.8), 1)
            waist = round(100 - i * 0.03, 1) if i % 7 == 0 else None
            # Body writes for yesterday exercise the date path; the route returns body_summary.
            d = today - timedelta(days=1) if i % 11 == 5 else today
            call(conn, "put_body", today, {"day": d.isoformat(), "weight_kg": wv, "waist_cm": waist},
                 lambda d=d, wv=wv, waist=waist, t=today: (svc.put_body(conn, 1, d, wv, waist),
                                                          svc.body_summary(conn, 1, t))[1])

        t = call(conn, "today", today, {}, lambda d=today: svc.today_overview(conn, 1, d))
        sug = t["suggestion"]
        if sug and rng.random() < 0.85:
            w = call(conn, "create_workout", today, {"type": sug}, lambda s=sug, d=today: svc.create_workout(conn, 1, s, d))
            if i == 3:
                call(conn, "create_workout", today, {"type": "hiit"}, lambda d=today: svc.create_workout(conn, 1, "hiit", d))
                wrong = {"block_key": "nope", "set_index": 0, "set_type": "work", "exercise_id": "pushup"}
                sid = str(next_uuid())
                call(conn, "put_set", today, {"wid": w["id"], "set_id": sid, "body": wrong},
                     lambda: svc.upsert_set(conn, 1, w["id"], sid, {**{f: None for f in svc.SET_FIELDS}, **wrong}))
            if rng.random() < 0.05:
                wid = w["id"]
                call(conn, "abandon", today, {"wid": wid}, lambda: svc.abandon_workout(conn, 1, wid))
            else:
                simulate_workout(conn, today, w)
                if i == 3:
                    wid = w["id"]
                    call(conn, "get_workout", today, {"wid": wid}, lambda: svc.get_workout(conn, 1, wid))
                    late = {"block_key": w["prescription"]["blocks"][0]["key"], "set_index": 9, "set_type": "work",
                            "exercise_id": w["prescription"]["blocks"][0].get("exercise_id", "x")}
                    sid = str(next_uuid())
                    call(conn, "put_set", today, {"wid": wid, "set_id": sid, "body": late},
                         lambda: svc.upsert_set(conn, 1, wid, sid, {**{f: None for f in svc.SET_FIELDS}, **late}))
        elif i == 50:
            call(conn, "create_workout", today, {"type": "bench_cardio"},
                 lambda d=today: svc.create_workout(conn, 1, "bench_cardio", d))
            simulate_workout(conn, today, ops[-1]["ok"])
        if i % 7 == 6:
            call(conn, "progress", today, {}, lambda d=today: svc.progress(conn, 1, d))
    last = START + timedelta(days=DAYS - 1)
    call(conn, "list_workouts", last, {"limit": 500}, lambda: svc.list_workouts(conn, 1, 500))
    call(conn, "get_workout", last, {"wid": "00000000-0000-4000-8000-000000000000"},
         lambda: svc.get_workout(conn, 1, "00000000-0000-4000-8000-000000000000"))

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps({"start": START.isoformat(), "ops": ops}, ensure_ascii=False))
    kinds: dict[str, int] = {}
    for o in ops:
        kinds[o["op"] + (" ERR" if "error" in o else "")] = kinds.get(o["op"] + (" ERR" if "error" in o else ""), 0) + 1
    print(len(ops), "ops", kinds)
    m = conn.execute("SELECT index_no, status, start_date, end_date FROM mesocycles").fetchall()
    print([tuple(r) for r in m])
    print(conn.execute("SELECT test_id, COUNT(*) FROM benchmarks GROUP BY test_id").fetchall())
    print(conn.execute("SELECT type, COUNT(*) FROM workouts GROUP BY type").fetchall())


if __name__ == "__main__":
    main(sys.argv[1])
