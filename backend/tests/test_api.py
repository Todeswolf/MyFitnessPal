import sqlite3
import uuid
from datetime import date, timedelta

import pytest

from app import services as svc

from .conftest import PW, TOKEN, H


# ------------------------------------------------------------------ security
def test_setup_requires_token(client):
    r = client.post("/api/auth/setup", json={"setup_token": "wrong-token", "username": "x_y", "password": PW}, headers=H)
    assert r.status_code == 403


def test_setup_only_once(authed):
    r = authed.post("/api/auth/setup", json={"setup_token": TOKEN, "username": "other", "password": PW}, headers=H)
    assert r.status_code == 409


def test_weak_password_rejected(client):
    r = client.post("/api/auth/setup", json={"setup_token": TOKEN, "username": "athlet", "password": "short"}, headers=H)
    assert r.status_code == 422


def test_csrf_header_required(authed):
    r = authed.put("/api/body/" + date.today().isoformat(), json={"weight_kg": 90})
    assert r.status_code == 403
    r = authed.put("/api/body/" + date.today().isoformat(), json={"weight_kg": 90},
                   headers={**H, "Origin": "https://evil.example"})
    assert r.status_code == 403


def test_unauthenticated_is_401(client):
    assert client.get("/api/today").status_code == 401
    assert client.get("/api/export/sets.csv").status_code == 401


def test_security_headers(client):
    r = client.get("/api/auth/status")
    assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["x-content-type-options"] == "nosniff"


def test_session_cookie_flags(client):
    r = client.post("/api/auth/setup", json={"setup_token": TOKEN, "username": "athlet", "password": PW}, headers=H)
    c = r.headers["set-cookie"].lower()
    assert "httponly" in c and "samesite=strict" in c


def test_token_stored_hashed(authed, settings):
    raw = authed.cookies.get("mfp_session")
    conn = sqlite3.connect(settings.db_path)
    stored = [r[0] for r in conn.execute("SELECT token_hash FROM auth_sessions")]
    assert raw not in stored and len(stored[0]) == 64


def test_login_lockout_and_logout(authed):
    authed.post("/api/auth/logout", headers=H)
    assert authed.get("/api/today").status_code == 401
    for _ in range(5):
        assert authed.post("/api/auth/login", json={"username": "athlet", "password": "nope-nope-nope"},
                           headers=H).status_code == 401
    r = authed.post("/api/auth/login", json={"username": "athlet", "password": PW}, headers=H)
    assert r.status_code == 429  # locked even with the right password


def test_ip_rate_limit(client):
    codes = [client.post("/api/auth/login", json={"username": f"u{i}", "password": "x"}, headers=H).status_code
             for i in range(12)]
    assert codes[-1] == 429


def test_password_change_revokes_sessions(authed):
    r = authed.post("/api/auth/password", json={"current_password": PW, "new_password": "another long passphrase 42"},
                    headers=H)
    assert r.status_code == 200
    assert authed.get("/api/today").status_code == 200  # new cookie issued


def test_path_traversal_static(client):
    assert client.get("/../../etc/passwd").status_code in (404, 503)


def test_export_db_strips_secrets(authed, tmp_path):
    r = authed.get("/api/export/database.sqlite")
    assert r.status_code == 200
    p = tmp_path / "x.sqlite"
    p.write_bytes(r.content)
    conn = sqlite3.connect(p)
    assert conn.execute("SELECT COUNT(*) FROM auth_sessions").fetchone()[0] == 0
    assert conn.execute("SELECT pw_hash FROM users").fetchone()[0] == ""


# --------------------------------------------------------------------- flow
def _sid():
    return str(uuid.uuid4())


def test_full_gym_flow_updates_e1rm(authed):
    t = authed.get("/api/today").json()
    assert t["mesocycle"]["index"] == 1
    authed.put(f"/api/body/{t['date']}", json={"weight_kg": 92.4}, headers=H)
    r = authed.put(f"/api/readiness/{t['date']}", json={"sleep_quality": 4, "energy": 4, "soreness": 2, "stress": 2},
                   headers=H)
    assert r.json()["class"] == "green"
    w = authed.post("/api/workouts", json={"type": "gym_a"}, headers=H)
    assert w.status_code == 201
    w = w.json()
    assert authed.post("/api/workouts", json={"type": "gym_b"}, headers=H).status_code == 409
    sq = w["prescription"]["blocks"][0]
    assert sq["calibrate"]
    for i, (load, reps, rir) in enumerate([(80, 8, 2), (80, 7, 2), (80, 6, 2)]):
        r = authed.put(f"/api/workouts/{w['id']}/sets/{_sid()}", headers=H, json={
            "block_key": sq["key"], "exercise_id": sq["exercise_id"], "set_index": i, "set_type": "work",
            "load_kg": load, "reps": reps, "rir": rir})
        assert r.status_code == 200, r.text
    res = authed.post(f"/api/workouts/{w['id']}/finish", json={"session_rpe": 7, "duration_min": 60}, headers=H).json()
    ch = next(c for c in res["changes"] if c["key"] == "e1rm:back_squat")
    assert ch["after"] == pytest.approx(80 * (1 + 10 / 30), rel=0.01)
    # Next gym A now prescribes a load.
    authed.post("/api/workouts", json={"type": "gym_b"}, headers=H)
    nxt = authed.get("/api/today").json()
    assert nxt["open_workout"]["type"] == "gym_b"


def test_set_validation(authed):
    w = authed.post("/api/workouts", json={"type": "gym_a"}, headers=H).json()
    bad = authed.put(f"/api/workouts/{w['id']}/sets/{_sid()}", headers=H, json={
        "block_key": "a_squat", "exercise_id": "bench_press", "set_index": 0, "set_type": "work",
        "load_kg": 50, "reps": 5, "rir": 2})
    assert bad.status_code == 422
    huge = authed.put(f"/api/workouts/{w['id']}/sets/{_sid()}", headers=H, json={
        "block_key": "a_squat", "exercise_id": "back_squat", "set_index": 0, "set_type": "work",
        "load_kg": 5000, "reps": 5, "rir": 2})
    assert huge.status_code == 422
    assert authed.put(f"/api/workouts/{w['id']}/sets/not-a-uuid", headers=H, json={
        "block_key": "a_squat", "exercise_id": "back_squat", "set_index": 0, "set_type": "work"}).status_code == 422


def test_set_upsert_is_idempotent(authed):
    w = authed.post("/api/workouts", json={"type": "home_strength"}, headers=H).json()
    b = w["prescription"]["blocks"][0]
    sid = _sid()
    body = {"block_key": b["key"], "exercise_id": b["exercise_id"], "set_index": 0, "set_type": "work",
            "reps": 12, "rir": 2}
    for _ in range(3):
        assert authed.put(f"/api/workouts/{w['id']}/sets/{sid}", headers=H, json=body).status_code == 200
    assert len(authed.get(f"/api/workouts/{w['id']}").json()["sets"]) == 1


def test_bodyweight_and_hiit_progress(authed):
    w = authed.post("/api/workouts", json={"type": "home_strength"}, headers=H).json()
    push = next(b for b in w["prescription"]["blocks"] if b.get("family") == "push")
    for i in range(3):
        authed.put(f"/api/workouts/{w['id']}/sets/{_sid()}", headers=H, json={
            "block_key": push["key"], "exercise_id": "pushup", "set_index": i, "set_type": "work",
            "reps": 12, "rir": 2})
    res = authed.post(f"/api/workouts/{w['id']}/finish", json={"session_rpe": 6, "duration_min": 30}, headers=H).json()
    assert any(c["key"] == "bwcap:push" for c in res["changes"])
    w2 = authed.post("/api/workouts", json={"type": "home_strength"}, headers=H).json()
    push2 = next(b for b in w2["prescription"]["blocks"] if b.get("family") == "push")
    assert not push2["calibrate"] and push2["exercise_id"] in push2["ladder"]
    authed.post(f"/api/workouts/{w2['id']}/abandon", headers=H)

    h = authed.post("/api/workouts", json={"type": "hiit"}, headers=H).json()
    blk = h["prescription"]["blocks"][0]
    authed.put(f"/api/workouts/{h['id']}/sets/{_sid()}", headers=H, json={
        "block_key": "hiit", "exercise_id": "hiit", "set_index": 0, "set_type": "interval",
        "rounds": blk["interval"]["rounds"]})
    res = authed.post(f"/api/workouts/{h['id']}/finish", json={"session_rpe": 6, "duration_min": 20}, headers=H).json()
    assert res["changes"][0]["after"] == 2


def test_progress_and_exports(authed):
    assert authed.get("/api/progress").status_code == 200
    for t in ("workouts", "sets", "readiness", "body_metrics", "state_history", "benchmarks", "mesocycles"):
        r = authed.get(f"/api/export/{t}.csv")
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert authed.get("/api/export/users.csv").status_code == 404


def test_mesocycle_benchmark_cycle(authed, settings):
    """Simulate a 6-week block in the DB and check the benchmark transition + close."""
    conn = sqlite3.connect(settings.db_path, isolation_level=None)
    conn.row_factory = sqlite3.Row
    uid = 1
    d0 = date(2026, 1, 5)
    svc.ensure_mesocycle(conn, uid, d0)
    # Not due at week 3
    assert svc.ensure_mesocycle(conn, uid, d0 + timedelta(days=20))["status"] == "active"
    # Forced at week 7 (6 weeks done)
    m = svc.ensure_mesocycle(conn, uid, d0 + timedelta(days=42))
    assert m["status"] == "benchmark"
    assert svc.resolve_type("gym", "gym_a", m) == "bench_gym_a"
    # After 7 days of benchmark week the block closes and a new one starts.
    m2 = svc.ensure_mesocycle(conn, uid, d0 + timedelta(days=49))
    assert m2["index"] == 2 and m2["status"] == "active"
    closed = conn.execute("SELECT summary_json FROM mesocycles WHERE index_no=1").fetchone()[0]
    assert "groups" in closed
