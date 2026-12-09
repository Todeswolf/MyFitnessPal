"""Application services: glue between persistence and the pure engine."""

from __future__ import annotations

import json
import sqlite3
import statistics
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from .engine import adaptation as A
from .engine import catalog as C
from .engine import strength as S
from .engine.planner import PlanContext, build_prescription
from .security import iso, utcnow

DEFAULT_BW = 80.0


class NotFound(Exception):
    pass


class Conflict(Exception):
    def __init__(self, msg: str, data: dict | None = None):
        super().__init__(msg)
        self.data = data or {}


def local_today(tz: str) -> date:
    return datetime.now(ZoneInfo(tz)).date()


# --------------------------------------------------------------------------
# Profile
# --------------------------------------------------------------------------
def ensure_profile(conn: sqlite3.Connection, uid: int) -> None:
    conn.execute(
        "INSERT OR IGNORE INTO profile (user_id, schedule_json, slot_choices_json, equipment_json, updated_at)"
        " VALUES (?,?,?,?,?)",
        (uid, json.dumps(C.DEFAULT_SCHEDULE), json.dumps(C.default_slot_choices()),
         json.dumps({"door": True, "table": False}), iso(utcnow())))


def get_profile(conn: sqlite3.Connection, uid: int) -> dict:
    ensure_profile(conn, uid)
    r = conn.execute("SELECT * FROM profile WHERE user_id = ?", (uid,)).fetchone()
    choices = C.default_slot_choices() | json.loads(r["slot_choices_json"])
    return {
        "birth_year": r["birth_year"], "sex": r["sex"], "height_cm": r["height_cm"],
        "experience": r["experience"], "low_impact": bool(r["low_impact"]), "cardio_test": r["cardio_test"],
        "schedule": json.loads(r["schedule_json"]), "slot_choices": choices,
        "equipment": json.loads(r["equipment_json"]), "parq": json.loads(r["parq_json"] or "null"),
        "onboarded": bool(r["onboarded"]),
    }


def update_profile(conn: sqlite3.Connection, uid: int, data: dict) -> dict:
    cur = get_profile(conn, uid)
    cur.update({k: v for k, v in data.items() if v is not None})
    for sid, ex in cur["slot_choices"].items():
        if sid not in C.SLOTS or ex not in C.SLOTS[sid].options:
            raise ValueError(f"Ungültige Übungswahl für {sid}")
    sched = cur["schedule"]
    if set(sched) != {str(i) for i in range(7)} or any(v not in C.SCHEDULE_CHOICES for v in sched.values()):
        raise ValueError("Ungültiger Wochenplan")
    conn.execute(
        "UPDATE profile SET birth_year=?, sex=?, height_cm=?, experience=?, low_impact=?, cardio_test=?,"
        " schedule_json=?, slot_choices_json=?, equipment_json=?, parq_json=?, onboarded=?, updated_at=?"
        " WHERE user_id=?",
        (cur["birth_year"], cur["sex"], cur["height_cm"], cur["experience"], int(cur["low_impact"]),
         cur["cardio_test"], json.dumps(sched), json.dumps(cur["slot_choices"]), json.dumps(cur["equipment"]),
         json.dumps(cur["parq"]), int(cur["onboarded"]), iso(utcnow()), uid))
    return get_profile(conn, uid)


# --------------------------------------------------------------------------
# Readiness & body
# --------------------------------------------------------------------------
def put_readiness(conn: sqlite3.Connection, uid: int, d: date, data: dict) -> dict:
    r = A.Readiness(data["sleep_quality"], data["energy"], data["soreness"], data["stress"], data.get("sleep_hours"))
    comp = A.readiness_composite(r)
    hist = [row[0] for row in conn.execute(
        "SELECT composite FROM readiness WHERE user_id=? AND date<? ORDER BY date DESC LIMIT 28",
        (uid, d.isoformat()))][::-1]
    cls, z = A.readiness_class(comp, hist, r.sleep_hours)
    conn.execute(
        "INSERT INTO readiness (user_id, date, sleep_quality, sleep_hours, energy, soreness, stress, resting_hr,"
        " steps, composite, class, zscore, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
        " ON CONFLICT(user_id, date) DO UPDATE SET sleep_quality=excluded.sleep_quality,"
        " sleep_hours=excluded.sleep_hours, energy=excluded.energy, soreness=excluded.soreness,"
        " stress=excluded.stress, resting_hr=excluded.resting_hr, steps=COALESCE(excluded.steps, steps),"
        " composite=excluded.composite, class=excluded.class, zscore=excluded.zscore",
        (uid, d.isoformat(), r.sleep_quality, r.sleep_hours, r.energy, r.soreness, r.stress,
         data.get("resting_hr"), data.get("steps"), comp, cls, z, iso(utcnow())))
    return {"date": d.isoformat(), "composite": round(comp, 2), "class": cls, "zscore": z,
            "advice": {"green": "Gut erholt – Training wie geplant.",
                       "yellow": "Etwas angeschlagen – Plan wird leicht reduziert.",
                       "red": "Deutlich unter deinem Normalwert – Erholungseinheit empfohlen."}[cls]}


def get_readiness(conn: sqlite3.Connection, uid: int, d: date) -> dict | None:
    r = conn.execute("SELECT * FROM readiness WHERE user_id=? AND date=?", (uid, d.isoformat())).fetchone()
    return dict(r) if r else None


def put_body(conn: sqlite3.Connection, uid: int, d: date, weight: float | None, waist: float | None) -> None:
    conn.execute(
        "INSERT INTO body_metrics (user_id, date, weight_kg, waist_cm, created_at) VALUES (?,?,?,?,?)"
        " ON CONFLICT(user_id, date) DO UPDATE SET weight_kg=COALESCE(excluded.weight_kg, weight_kg),"
        " waist_cm=COALESCE(excluded.waist_cm, waist_cm)",
        (uid, d.isoformat(), weight, waist, iso(utcnow())))


def weight_series(conn: sqlite3.Connection, uid: int, since: date | None = None) -> list[tuple[date, float]]:
    q = "SELECT date, weight_kg FROM body_metrics WHERE user_id=? AND weight_kg IS NOT NULL"
    args: list = [uid]
    if since:
        q += " AND date >= ?"
        args.append(since.isoformat())
    return [(date.fromisoformat(r[0]), r[1]) for r in conn.execute(q + " ORDER BY date", args)]


def current_bodyweight(conn: sqlite3.Connection, uid: int) -> float:
    tr = A.weight_trend(weight_series(conn, uid))
    return tr[-1][1] if tr else DEFAULT_BW


def body_summary(conn: sqlite3.Connection, uid: int, today: date) -> dict:
    pts = weight_series(conn, uid)
    trend = A.weight_trend(pts)
    window = [p for p in trend if p[0] >= today - timedelta(days=21)]
    rate = A.slope_per_week(window)
    waist = conn.execute("SELECT date, waist_cm FROM body_metrics WHERE user_id=? AND waist_cm IS NOT NULL"
                         " ORDER BY date DESC LIMIT 1", (uid,)).fetchone()
    return {
        "latest": {"date": pts[-1][0].isoformat(), "weight_kg": pts[-1][1]} if pts else None,
        "trend_kg": trend[-1][1] if trend else None,
        "rate_kg_per_week": round(rate, 2) if rate is not None else None,
        "rate_pct_per_week": round(100 * rate / trend[-1][1], 2) if rate is not None and trend else None,
        "waist": {"date": waist[0], "cm": waist[1]} if waist else None,
    }


# --------------------------------------------------------------------------
# Model state
# --------------------------------------------------------------------------
def get_state(conn: sqlite3.Connection, uid: int, key: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM model_state WHERE user_id=? AND key=?", (uid, key)).fetchone()


def set_state(conn: sqlite3.Connection, uid: int, key: str, *, value: float | None, variance: float | None = None,
              level: int | None = None, ref: str | None = None, d: date, source: str,
              observation: float | None = None, workout_id: str | None = None, bodyweight: float | None = None) -> None:
    now = iso(utcnow())
    conn.execute(
        "INSERT INTO model_state (user_id, key, value, variance, level, ref, updated_at) VALUES (?,?,?,?,?,?,?)"
        " ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value, variance=excluded.variance,"
        " level=excluded.level, ref=excluded.ref, updated_at=excluded.updated_at",
        (uid, key, value, variance, level, ref, now))
    conn.execute(
        "INSERT INTO state_history (user_id, key, date, value, variance, level, ref, observation, bodyweight_kg,"
        " source, workout_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (uid, key, d.isoformat(), value, variance, level, ref, observation, bodyweight, source, workout_id))


def _all_states(conn: sqlite3.Connection, uid: int) -> dict[str, sqlite3.Row]:
    return {r["key"]: r for r in conn.execute("SELECT * FROM model_state WHERE user_id=?", (uid,))}


# --------------------------------------------------------------------------
# Mesocycles
# --------------------------------------------------------------------------
def _meso_row(conn, uid) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM mesocycles WHERE user_id=? AND status IN ('active','benchmark')"
                        " ORDER BY id DESC LIMIT 1", (uid,)).fetchone()


def _week_of(start: str, today: date) -> int:
    return (today - date.fromisoformat(start)).days // 7 + 1


def _planned_sessions(schedule: dict, start: date, end: date) -> int:
    n, d = 0, start
    while d <= end:
        if schedule.get(str(d.weekday())) != "rest":
            n += 1
        d += timedelta(days=1)
    return n


def _done_count(conn, uid, start: date, end: date) -> int:
    return conn.execute("SELECT COUNT(*) FROM workouts WHERE user_id=? AND status='done' AND date BETWEEN ? AND ?",
                        (uid, start.isoformat(), end.isoformat())).fetchone()[0]


def _readiness_mean(conn, uid, start: date, end: date) -> tuple[float | None, int]:
    vals = [r[0] for r in conn.execute("SELECT composite FROM readiness WHERE user_id=? AND date BETWEEN ? AND ?",
                                       (uid, start.isoformat(), end.isoformat()))]
    return (statistics.fmean(vals) if vals else None), len(vals)


def _stagnant_fraction(conn, uid, since: date, today: date) -> float | None:
    keys = [r[0] for r in conn.execute(
        "SELECT DISTINCT key FROM state_history WHERE user_id=? AND date>=? AND (key LIKE 'e1rm:%' OR key LIKE 'bwcap:%')",
        (uid, since.isoformat()))]
    flags = []
    ref_day = today - timedelta(days=14)
    for k in keys:
        now_v = conn.execute("SELECT value FROM state_history WHERE user_id=? AND key=? ORDER BY id DESC LIMIT 1",
                             (uid, k)).fetchone()
        old = conn.execute("SELECT value FROM state_history WHERE user_id=? AND key=? AND date<=? ORDER BY id DESC"
                           " LIMIT 1", (uid, k, ref_day.isoformat())).fetchone()
        if not old or not now_v:
            continue
        flags.append((now_v[0] / old[0] - 1) < 0.005)
    return (sum(flags) / len(flags)) if flags else None


def _block_signals(conn, uid, meso: sqlite3.Row, schedule: dict, today: date) -> A.BlockSignals:
    start = date.fromisoformat(meso["start_date"])
    weeks_done = (today - start).days // 7
    base, nb = _readiness_mean(conn, uid, start, start + timedelta(days=13))
    recent, nr = _readiness_mean(conn, uid, today - timedelta(days=7), today)
    drop = (base - recent) if (base is not None and recent is not None and nb >= 3 and nr >= 3) else None
    w_start = max(start, today - timedelta(days=14))
    planned = _planned_sessions(schedule, w_start, today - timedelta(days=1))
    adherence = (_done_count(conn, uid, w_start, today - timedelta(days=1)) / planned) if planned else None
    return A.BlockSignals(weeks_done, drop, _stagnant_fraction(conn, uid, start, today), adherence)


def ensure_mesocycle(conn: sqlite3.Connection, uid: int, today: date) -> dict:
    prof = get_profile(conn, uid)
    m = _meso_row(conn, uid)
    if m is None:
        conn.execute("INSERT INTO mesocycles (user_id, index_no, start_date, status) VALUES (?,?,?, 'active')",
                     (uid, 1, today.isoformat()))
        m = _meso_row(conn, uid)
    if m["status"] == "active":
        week = _week_of(m["start_date"], today)
        decisions = json.loads(m["decisions_json"])
        if week - 1 >= A.MIN_WEEKS and str(week) not in decisions:
            sig = _block_signals(conn, uid, m, prof["schedule"], today)
            go, reason = A.should_benchmark(sig)
            decisions[str(week)] = {"benchmark": go, "reason": reason, "signals": sig.__dict__}
            conn.execute("UPDATE mesocycles SET decisions_json=? WHERE id=?", (json.dumps(decisions), m["id"]))
            if go:
                conn.execute("UPDATE mesocycles SET status='benchmark', benchmark_start=? WHERE id=?",
                             (today.isoformat(), m["id"]))
            m = _meso_row(conn, uid)
    if m["status"] == "benchmark":
        done = _bench_done(conn, uid, m)
        if set(C.BENCHMARK_TYPES) <= done or today >= date.fromisoformat(m["benchmark_start"]) + timedelta(days=7):
            close_mesocycle(conn, uid, m, today)
            m = _meso_row(conn, uid)
    return _meso_dict(conn, uid, m, today)


def _bench_done(conn, uid, m) -> set[str]:
    if not m["benchmark_start"]:
        return set()
    return {r[0] for r in conn.execute(
        "SELECT DISTINCT type FROM workouts WHERE user_id=? AND status='done' AND mesocycle_id=? AND type LIKE 'bench_%'",
        (uid, m["id"]))}


def _meso_dict(conn, uid, m, today: date) -> dict:
    decisions = json.loads(m["decisions_json"])
    last = decisions[max(decisions, key=int)] if decisions else None
    return {
        "id": m["id"], "index": m["index_no"], "start_date": m["start_date"], "status": m["status"],
        "week": _week_of(m["start_date"], today), "benchmark_start": m["benchmark_start"],
        "volume_adj": json.loads(m["volume_adj_json"]), "last_decision": last,
        "bench_done": sorted(_bench_done(conn, uid, m)),
    }


def close_mesocycle(conn: sqlite3.Connection, uid: int, m: sqlite3.Row, today: date) -> dict:
    start = date.fromisoformat(m["start_date"])
    prof = get_profile(conn, uid)
    groups: dict[str, list[float]] = {"lower": [], "push": [], "pull": [], "core": []}
    key_group = {}
    for s in C.SLOTS.values():
        for ex in s.options:
            key_group.setdefault(f"e1rm:{ex}", s.group)
    for fs in C.HOME_STRENGTH:
        key_group[f"bwcap:{fs.family}"] = fs.group
    details = {}
    for key, grp in key_group.items():
        end_v = conn.execute("SELECT value FROM state_history WHERE user_id=? AND key=? ORDER BY id DESC LIMIT 1",
                             (uid, key)).fetchone()
        if not end_v:
            continue
        start_v = conn.execute("SELECT value FROM state_history WHERE user_id=? AND key=? AND date<? ORDER BY id DESC"
                               " LIMIT 1", (uid, key, start.isoformat())).fetchone() or conn.execute(
            "SELECT value FROM state_history WHERE user_id=? AND key=? AND date>=? ORDER BY id LIMIT 1",
            (uid, key, start.isoformat())).fetchone()
        ch = A.safe_ratio(end_v[0], start_v[0] if start_v else None)
        if ch is not None:
            groups[grp].append(ch)
            details[key] = round(ch, 4)
    base, nb = _readiness_mean(conn, uid, start, start + timedelta(days=13))
    recent, nr = _readiness_mean(conn, uid, today - timedelta(days=14), today)
    drop = (base - recent) if (base is not None and recent is not None and nb >= 3 and nr >= 3) else None
    recovered = drop is None or drop < 0.4
    planned = _planned_sessions(prof["schedule"], start, today - timedelta(days=1))
    adherence = (_done_count(conn, uid, start, today - timedelta(days=1)) / planned) if planned else None
    vol = json.loads(m["volume_adj_json"])
    group_out = {}
    for g, changes in groups.items():
        prog = statistics.fmean(changes) if changes else None
        new, reason = A.recalibrate_volume(vol.get(g, 0), A.GroupResult(g, prog, recovered, adherence))
        vol[g] = new
        group_out[g] = {"progress": round(prog, 4) if prog is not None else None, "volume_adj": new, "reason": reason}
    body = body_summary(conn, uid, today)
    for test_id, val, unit in (("weight_trend", body["trend_kg"], "kg"),
                               ("waist", body["waist"]["cm"] if body["waist"] else None, "cm")):
        if val is not None:
            conn.execute("INSERT INTO benchmarks (user_id, mesocycle_id, date, test_id, value, unit) VALUES (?,?,?,?,?,?)",
                         (uid, m["id"], today.isoformat(), test_id, val, unit))
    summary = {"weeks": (date.fromisoformat(m["benchmark_start"] or today.isoformat()) - start).days / 7,
               "groups": group_out, "details": details, "readiness_drop": drop, "adherence": adherence,
               "body": body}
    conn.execute("UPDATE mesocycles SET status='closed', end_date=?, summary_json=? WHERE id=?",
                 (today.isoformat(), json.dumps(summary), m["id"]))
    conn.execute("INSERT INTO mesocycles (user_id, index_no, start_date, status, volume_adj_json) VALUES (?,?,?,'active',?)",
                 (uid, m["index_no"] + 1, today.isoformat(), json.dumps(vol)))
    return summary


# --------------------------------------------------------------------------
# Today / week
# --------------------------------------------------------------------------
GYM_TYPES = ("gym_a", "gym_b", "bench_gym_a", "bench_gym_b")


def _next_gym(conn, uid, before: date | None = None) -> str:
    q = "SELECT type FROM workouts WHERE user_id=? AND status='done' AND type IN ({})".format(
        ",".join("?" * len(GYM_TYPES)))
    args: list = [uid, *GYM_TYPES]
    if before:
        q += " AND date < ?"
        args.append(before.isoformat())
    r = conn.execute(q + " ORDER BY finished_at DESC LIMIT 1", args).fetchone()
    return "gym_b" if r and r[0].endswith("gym_a") else "gym_a"


def resolve_type(kind: str, gym_next: str, meso: dict) -> str | None:
    if kind == "rest":
        return None
    t = gym_next if kind == "gym" else kind
    if meso["status"] == "benchmark":
        b = C.BENCHMARK_FOR.get(t)
        if b and b not in meso["bench_done"]:
            return b
    return t


def today_overview(conn: sqlite3.Connection, uid: int, today: date) -> dict:
    prof = get_profile(conn, uid)
    meso = ensure_mesocycle(conn, uid, today)
    readiness = get_readiness(conn, uid, today)
    kind = prof["schedule"][str(today.weekday())]
    gym_next = _next_gym(conn, uid)
    suggestion = resolve_type(kind, gym_next, meso)
    alternatives = sorted({resolve_type(k, gym_next, meso) for k in ("gym", "home_strength", "hiit", "zone2")} - {None}
                          | {"recovery"})
    if readiness and readiness["class"] == "red" and suggestion and not suggestion.startswith("bench"):
        suggestion = "recovery"
    open_w = conn.execute("SELECT id, type, date FROM workouts WHERE user_id=? AND status='in_progress'"
                          " ORDER BY started_at DESC LIMIT 1", (uid,)).fetchone()
    # Week view (Mon..Sun) with a projected gym A/B alternation.
    monday = today - timedelta(days=today.weekday())
    done = {}
    for r in conn.execute("SELECT id, date, type, session_rpe, duration_min FROM workouts WHERE user_id=? AND"
                          " status='done' AND date BETWEEN ? AND ? ORDER BY finished_at",
                          (uid, monday.isoformat(), (monday + timedelta(days=6)).isoformat())):
        done.setdefault(r["date"], []).append(dict(r))
    week, proj = [], gym_next
    for i in range(7):
        d = monday + timedelta(days=i)
        k = prof["schedule"][str(i)]
        planned = None
        already = d == today and bool(done.get(d.isoformat()))
        if d >= today and k != "rest" and not already:
            planned = resolve_type(k, proj, meso)
            if k == "gym":
                proj = "gym_b" if proj == "gym_a" else "gym_a"
        week.append({"date": d.isoformat(), "planned": planned, "kind": k, "done": done.get(d.isoformat(), [])})
    return {
        "date": today.isoformat(), "suggestion": suggestion, "scheduled_kind": kind,
        "alternatives": alternatives, "readiness": readiness, "mesocycle": meso, "week": week,
        "open_workout": dict(open_w) if open_w else None, "body": body_summary(conn, uid, today),
        "onboarded": prof["onboarded"], "workout_types": C.WORKOUT_TYPES,
    }


# --------------------------------------------------------------------------
# Workouts
# --------------------------------------------------------------------------
def plan_context(conn: sqlite3.Connection, uid: int, wtype: str, meso: dict, readiness_cls: str) -> PlanContext:
    prof = get_profile(conn, uid)
    states = _all_states(conn, uid)
    ctx = PlanContext(
        workout_type=wtype, week=min(meso["week"], 6),
        deload=meso["status"] == "benchmark" and not wtype.startswith("bench_") and wtype != "recovery",
        readiness=readiness_cls, slot_choices=prof["slot_choices"], volume_adj=meso["volume_adj"],
        bodyweight_kg=current_bodyweight(conn, uid), equipment=prof["equipment"],
        low_impact=prof["low_impact"], cardio_test=prof["cardio_test"])
    for k, r in states.items():
        kind, _, name = k.partition(":")
        if kind == "e1rm" and r["value"]:
            ctx.e1rm[name] = r["value"]
        elif kind == "bwcap" and r["value"]:
            ctx.bw_capacity[name] = r["value"]
            if r["ref"]:
                ctx.bw_current[name] = r["ref"]
        elif kind == "hold":
            ctx.hold[name] = (r["value"], r["level"] if r["level"] is not None else 1)
        elif k == "hiit":
            ctx.hiit_level = int(r["level"] or 0)
        elif k == "zone2":
            ctx.zone2_min = int(r["value"] or 30)
    return ctx


def create_workout(conn: sqlite3.Connection, uid: int, wtype: str, today: date) -> dict:
    if wtype not in C.WORKOUT_TYPES:
        raise ValueError("Unbekannter Einheitentyp")
    open_w = conn.execute("SELECT id FROM workouts WHERE user_id=? AND status='in_progress'", (uid,)).fetchone()
    if open_w:
        raise Conflict("Es läuft bereits eine Einheit", {"workout_id": open_w[0]})
    meso = ensure_mesocycle(conn, uid, today)
    if wtype.startswith("bench_") and meso["status"] != "benchmark":
        # Allowed (e.g. baseline test), but logged as out-of-block benchmark.
        pass
    rd = get_readiness(conn, uid, today)
    cls = rd["class"] if rd else "green"
    pres = build_prescription(plan_context(conn, uid, wtype, meso, cls))
    wid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO workouts (id, user_id, mesocycle_id, meso_week, date, type, status, started_at, readiness_class,"
        " prescription_json) VALUES (?,?,?,?,?,?, 'in_progress', ?,?,?)",
        (wid, uid, meso["id"], meso["week"], today.isoformat(), wtype, iso(utcnow()), cls, json.dumps(pres)))
    return get_workout(conn, uid, wid)


def get_workout(conn: sqlite3.Connection, uid: int, wid: str) -> dict:
    w = conn.execute("SELECT * FROM workouts WHERE id=? AND user_id=?", (wid, uid)).fetchone()
    if not w:
        raise NotFound("Einheit nicht gefunden")
    sets = [dict(r) for r in conn.execute("SELECT * FROM sets WHERE workout_id=? ORDER BY block_key, set_index", (wid,))]
    out = dict(w)
    out["prescription"] = json.loads(out.pop("prescription_json"))
    out["result"] = json.loads(out.pop("result_json") or "null")
    out["sets"] = sets
    return out


SET_FIELDS = ("block_key", "exercise_id", "set_index", "set_type", "target_load_kg", "target_reps", "target_rir",
              "target_seconds", "load_kg", "reps", "rir", "seconds", "distance_m", "avg_hr", "rounds")


def upsert_set(conn: sqlite3.Connection, uid: int, wid: str, set_id: str, data: dict) -> dict:
    w = conn.execute("SELECT status, prescription_json FROM workouts WHERE id=? AND user_id=?", (wid, uid)).fetchone()
    if not w:
        raise NotFound("Einheit nicht gefunden")
    if w["status"] != "in_progress":
        raise Conflict("Einheit ist bereits abgeschlossen")
    pres = json.loads(w["prescription_json"])
    block = next((b for b in pres["blocks"] if b["key"] == data["block_key"]), None)
    if block is None:
        raise ValueError("Unbekannter Block")
    allowed = {block.get("exercise_id")} | set(block.get("ladder", []))
    if block["key"] in C.SLOTS:
        allowed |= set(C.SLOTS[block["key"]].options)
    if data["exercise_id"] not in allowed and data["exercise_id"] != block["key"]:
        raise ValueError("Übung passt nicht zum Block")
    existing = conn.execute("SELECT workout_id, user_id FROM sets WHERE id=?", (set_id,)).fetchone()
    if existing and (existing["workout_id"] != wid or existing["user_id"] != uid):
        raise Conflict("Satz-ID gehört zu einer anderen Einheit")
    bw = current_bodyweight(conn, uid) if block["kind"] == "bodyweight" else None
    vals = [data.get(f) for f in SET_FIELDS]
    conn.execute(
        f"INSERT INTO sets (id, workout_id, user_id, {', '.join(SET_FIELDS)}, bodyweight_kg, logged_at)"
        f" VALUES (?,?,?,{','.join('?' * len(SET_FIELDS))},?,?)"
        f" ON CONFLICT(id) DO UPDATE SET {', '.join(f'{f}=excluded.{f}' for f in SET_FIELDS)}",
        (set_id, wid, uid, *vals, bw, iso(utcnow())))
    return {"id": set_id, "ok": True}


def delete_set(conn: sqlite3.Connection, uid: int, wid: str, set_id: str) -> None:
    w = conn.execute("SELECT status FROM workouts WHERE id=? AND user_id=?", (wid, uid)).fetchone()
    if not w:
        raise NotFound("Einheit nicht gefunden")
    if w["status"] != "in_progress":
        raise Conflict("Einheit ist bereits abgeschlossen")
    conn.execute("DELETE FROM sets WHERE id=? AND workout_id=? AND user_id=?", (set_id, wid, uid))


def abandon_workout(conn: sqlite3.Connection, uid: int, wid: str) -> None:
    n = conn.execute("UPDATE workouts SET status='abandoned', finished_at=? WHERE id=? AND user_id=? AND"
                     " status='in_progress'", (iso(utcnow()), wid, uid)).rowcount
    if not n:
        raise NotFound("Keine laufende Einheit mit dieser ID")


def _days_since(row: sqlite3.Row | None, today: date) -> float:
    if not row:
        return 0.0
    return max(0.0, (today - datetime.fromisoformat(row["updated_at"]).date()).days)


def _age(prof: dict, today: date) -> int | None:
    return today.year - prof["birth_year"] if prof.get("birth_year") else None


def finish_workout(conn: sqlite3.Connection, uid: int, wid: str, session_rpe: float, duration_min: float,
                   notes: str | None, today: date) -> dict:
    w = get_workout(conn, uid, wid)
    if w["status"] != "in_progress":
        raise Conflict("Einheit ist nicht mehr offen")
    pres = w["prescription"]
    prof = get_profile(conn, uid)
    bw = current_bodyweight(conn, uid)
    by_block: dict[str, list[dict]] = {}
    for s in w["sets"]:
        by_block.setdefault(s["block_key"], []).append(s)
    changes: list[dict] = []
    hints: list[str] = []
    bench_rows: list[tuple[str, float, str, dict]] = []

    for b in pres["blocks"]:
        logged = by_block.get(b["key"], [])
        kind = b["kind"]
        if kind == "loaded":
            per_ex: dict[str, list[S.SetObs]] = {}
            for s in logged:
                if s["set_type"] in ("work", "test") and s["load_kg"] and s["reps"]:
                    per_ex.setdefault(s["exercise_id"], []).append(
                        S.SetObs(s["load_kg"], s["reps"], s["rir"] if s["rir"] is not None else 2,
                                 test=s["set_type"] == "test"))
            for ex_id, obs in per_ex.items():
                ch = _kalman_step(conn, uid, f"e1rm:{ex_id}", obs, today, wid, bodyweight=False)
                ch["label"] = C.EXERCISES[ex_id].name
                changes.append(ch)
                if any(o.test for o in obs):
                    bench_rows.append((f"e1rm:{ex_id}", ch["observation"], "kg",
                                       {"sets": [o.__dict__ for o in obs]}))
        elif kind == "bodyweight":
            fam = b["family"]
            obs, used = [], None
            for s in logged:
                if s["set_type"] in ("work", "test") and s["reps"]:
                    ex = C.EXERCISES[s["exercise_id"]]
                    obs.append(S.SetObs((ex.bw_factor or 0.5) * (s["bodyweight_kg"] or bw), s["reps"],
                                        s["rir"] if s["rir"] is not None else 2, test=s["set_type"] == "test"))
                    used = s["exercise_id"]
                    if s["set_type"] == "test":
                        bench_rows.append((f"max_reps:{used}", s["reps"], "reps", {}))
            if obs:
                ch = _kalman_step(conn, uid, f"bwcap:{fam}", obs, today, wid, bodyweight=True, ref=used, bw=bw)
                ch["label"] = C.FAMILY_NAMES[fam]
                changes.append(ch)
                top = max(logged, key=lambda s: (s["reps"] or 0) + (s["rir"] or 0))
                if (top["reps"] or 0) >= b.get("rep_max", 20) and (top["rir"] or 0) >= 2:
                    hints.append(f"{C.FAMILY_NAMES[fam]}: Nächstes Mal schwerere Variante.")
                if any(o.test for o in obs):
                    bench_rows.append((f"bwcap:{fam}", ch["after"], "kg", {"bodyweight": bw}))
        elif kind == "hold":
            secs = [s["seconds"] for s in logged if s["seconds"]]
            if secs:
                ex_id = logged[-1]["exercise_id"]
                lvl = C.FAMILIES["core"].index(ex_id) if ex_id in C.FAMILIES["core"] else 1
                prev = get_state(conn, uid, "hold:core")
                cap_prev = prev["value"] if prev and prev["level"] == lvl else None
                cap = S.hold_update(cap_prev, max(secs))
                set_state(conn, uid, "hold:core", value=cap, level=lvl, ref=ex_id, d=today, source="session",
                          observation=max(secs), workout_id=wid)
                changes.append({"key": "hold:core", "label": "Rumpf (Halten)", "before": cap_prev, "after": round(cap, 1),
                                "unit": "s"})
                if any(s["set_type"] == "test" for s in logged):
                    bench_rows.append(("hold_max:" + ex_id, max(secs), "s", {}))
        elif kind == "interval":
            st = get_state(conn, uid, "hiit")
            lvl = int(st["level"]) if st and st["level"] is not None else 0
            done_rounds = max([s["rounds"] or 0 for s in logged] or [0])
            completed = done_rounds >= b["interval"]["rounds"]
            new = A.hiit_next_level(lvl, len(C.HIIT_LEVELS), session_rpe, completed)
            set_state(conn, uid, "hiit", value=session_rpe, level=new, d=today, source="session",
                      observation=done_rounds, workout_id=wid)
            changes.append({"key": "hiit", "label": "Intervall-Stufe", "before": lvl + 1, "after": new + 1, "unit": ""})
        elif kind == "steady" and pres["type"] == "zone2":
            st = get_state(conn, uid, "zone2")
            cur = int(st["value"]) if st and st["value"] else 30
            mins = max([(s["seconds"] or 0) / 60 for s in logged] or [duration_min or 0])
            completed = mins >= 0.9 * b["steady"]["minutes"]
            new = A.zone2_next_minutes(cur, session_rpe, completed, C.ZONE2_MIN, C.ZONE2_MAX, C.ZONE2_STEP)
            set_state(conn, uid, "zone2", value=new, d=today, source="session", observation=mins, workout_id=wid)
            changes.append({"key": "zone2", "label": "Zone-2-Dauer", "before": cur, "after": new, "unit": "min"})
        elif kind == "cardio_test" and logged:
            s = logged[0]
            raw = {"distance_m": s["distance_m"], "seconds": s["seconds"], "avg_hr": s["avg_hr"]}
            vo2 = None
            if b["protocol"] == "cooper" and s["distance_m"]:
                vo2 = A.vo2max_cooper(s["distance_m"])
            elif b["protocol"] == "ukk" and s["seconds"] and s["avg_hr"]:
                age = _age(prof, today)
                if age and prof["height_cm"] and prof["sex"]:
                    bmi = bw / (prof["height_cm"] / 100) ** 2
                    vo2 = A.vo2max_ukk(s["seconds"] / 60, s["avg_hr"], age, bmi, prof["sex"])
                else:
                    hints.append("Für die VO₂max-Schätzung bitte Geburtsjahr, Geschlecht und Größe im Profil angeben.")
            if vo2 is not None:
                bench_rows.append(("vo2max", vo2, "ml/kg/min", {"protocol": b["protocol"], **raw}))
                changes.append({"key": "vo2max", "label": "VO₂max (geschätzt)", "before": None, "after": vo2,
                                "unit": "ml/kg/min"})

    for test_id, val, unit, raw in bench_rows:
        conn.execute("INSERT INTO benchmarks (user_id, mesocycle_id, date, test_id, value, unit, raw_json, workout_id)"
                     " VALUES (?,?,?,?,?,?,?,?)",
                     (uid, w["mesocycle_id"], today.isoformat(), test_id, val, unit, json.dumps(raw), wid))
    result = {"changes": changes, "hints": hints, "benchmarks": len(bench_rows),
              "load": round(session_rpe * duration_min, 1)}
    conn.execute("UPDATE workouts SET status='done', finished_at=?, session_rpe=?, duration_min=?, notes=?, result_json=?"
                 " WHERE id=?", (iso(utcnow()), session_rpe, duration_min, notes, json.dumps(result), wid))
    return result


def _kalman_step(conn, uid, key: str, obs: list[S.SetObs], today: date, wid: str, *, bodyweight: bool,
                 ref: str | None = None, bw: float | None = None) -> dict:
    so = S.session_observation(obs, bodyweight=bodyweight)
    prev = get_state(conn, uid, key)
    est = None
    if prev and prev["value"]:
        est = S.predict(S.Estimate(prev["value"], prev["variance"] or (0.1 * prev["value"]) ** 2),
                        _days_since(prev, today))
    assert so is not None
    z, rel = so
    new = S.update(est, z, rel)
    set_state(conn, uid, key, value=round(new.mean, 2), variance=new.var, ref=ref or (prev["ref"] if prev else None),
              d=today, source="test" if any(o.test for o in obs) else "session", observation=round(z, 2),
              workout_id=wid, bodyweight=bw)
    before = prev["value"] if prev else None
    return {"key": key, "before": before, "after": round(new.mean, 1), "sd": round(new.sd, 1),
            "observation": round(z, 1), "unit": "kg",
            "delta_pct": round(100 * (new.mean / before - 1), 1) if before else None}


def list_workouts(conn: sqlite3.Connection, uid: int, limit: int = 50) -> list[dict]:
    return [dict(r) for r in conn.execute(
        "SELECT id, date, type, status, session_rpe, duration_min, meso_week, readiness_class FROM workouts"
        " WHERE user_id=? ORDER BY started_at DESC LIMIT ?", (uid, limit))]


# --------------------------------------------------------------------------
# Progress
# --------------------------------------------------------------------------
REFERENCE_VARIATION = {"push": "pushup", "squat": "bulgarian_split_squat", "hinge": "single_leg_hip_thrust",
                       "pull": "door_towel_row"}


def progress(conn: sqlite3.Connection, uid: int, today: date) -> dict:
    series: dict[str, list] = {}
    for r in conn.execute("SELECT key, date, value, variance, bodyweight_kg FROM state_history WHERE user_id=?"
                          " AND (key LIKE 'e1rm:%' OR key LIKE 'bwcap:%') ORDER BY id", (uid,)):
        kind, _, name = r["key"].partition(":")
        if kind == "e1rm":
            label, unit, v, sd = C.EXERCISES[name].name, "kg e1RM", r["value"], (r["variance"] or 0) ** 0.5
        else:
            ref = C.EXERCISES[REFERENCE_VARIATION[name]]
            bwk = r["bodyweight_kg"] or DEFAULT_BW
            v = S.rtf_for(r["value"], ref.bw_factor * bwk)
            sd = None
            label, unit = f"{C.FAMILY_NAMES[name]} – max. {ref.name} (geschätzt)", "Wdh."
        s = series.setdefault(r["key"], {"label": label, "unit": unit, "points": []})
        pts = s["points"]
        point = {"date": r["date"], "value": round(v, 1), "sd": round(sd, 1) if sd else None}
        if pts and pts[-1]["date"] == r["date"]:
            pts[-1] = point
        else:
            pts.append(point)
    w = weight_series(conn, uid)
    trend = A.weight_trend(w)
    readiness = [dict(r) for r in conn.execute(
        "SELECT date, composite, class, steps FROM readiness WHERE user_id=? AND date>=? ORDER BY date",
        (uid, (today - timedelta(days=90)).isoformat()))]
    weekly = [dict(r) for r in conn.execute(
        "SELECT strftime('%Y-%W', date) AS week, MIN(date) AS from_date, COUNT(*) AS sessions,"
        " ROUND(SUM(COALESCE(session_rpe,0) * COALESCE(duration_min,0))) AS load,"
        " ROUND(SUM(COALESCE(duration_min,0))) AS minutes"
        " FROM workouts WHERE user_id=? AND status='done' GROUP BY week ORDER BY week DESC LIMIT 16", (uid,))][::-1]
    benches = [dict(r) for r in conn.execute(
        "SELECT b.date, b.test_id, b.value, b.unit, m.index_no AS block FROM benchmarks b LEFT JOIN mesocycles m"
        " ON m.id=b.mesocycle_id WHERE b.user_id=? ORDER BY b.date", (uid,))]
    mesos = [{"index": r["index_no"], "start": r["start_date"], "end": r["end_date"], "status": r["status"],
              "summary": json.loads(r["summary_json"] or "null")}
             for r in conn.execute("SELECT * FROM mesocycles WHERE user_id=? ORDER BY id", (uid,))]
    return {
        "strength": series,
        "weight": {"raw": [{"date": d.isoformat(), "value": v} for d, v in w],
                   "trend": [{"date": d.isoformat(), "value": v} for d, v in trend]},
        "body": body_summary(conn, uid, today),
        "readiness": readiness, "weekly": weekly, "benchmarks": benches, "mesocycles": mesos,
    }
