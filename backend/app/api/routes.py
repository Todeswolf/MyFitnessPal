"""HTTP API. Thin layer: auth + validation + transactions -> services."""

from __future__ import annotations

import csv
import hmac
import io
import os
import re
import sqlite3
import tempfile
from collections.abc import Iterator
from datetime import date, datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from .. import db, security
from .. import services as svc
from ..config import Settings
from ..engine import catalog as C
from . import schemas as sch

router = APIRouter(prefix="/api")

UUID_RE = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_conn(settings: Settings = Depends(get_settings)) -> Iterator[sqlite3.Connection]:
    conn = db.connect(settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


class User:
    def __init__(self, uid: int, username: str, sid: int):
        self.id, self.username, self.sid = uid, username, sid


def current_user(request: Request, conn: sqlite3.Connection = Depends(get_conn),
                 settings: Settings = Depends(get_settings)) -> User:
    row = security.session_user(conn, request.cookies.get(settings.cookie_name), settings)
    if row is None:
        raise HTTPException(401, "Nicht angemeldet")
    return User(row["id"], row["username"], row["sid"])


def today(settings: Settings = Depends(get_settings)) -> date:
    return svc.local_today(settings.timezone)


def _parse_date(s: str, today_: date) -> date:
    try:
        d = date.fromisoformat(s)
    except ValueError as e:
        raise HTTPException(422, "Ungültiges Datum") from e
    if d > today_ + timedelta(days=1) or d < today_ - timedelta(days=366):
        raise HTTPException(422, "Datum außerhalb des erlaubten Bereichs")
    return d


def _wrap(fn):
    try:
        return fn()
    except svc.NotFound as e:
        raise HTTPException(404, str(e)) from e
    except svc.Conflict as e:
        raise HTTPException(409, {"message": str(e), **e.data}) from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


# --------------------------------------------------------------------------
# Auth
# --------------------------------------------------------------------------
@router.get("/auth/status")
def auth_status(request: Request, conn=Depends(get_conn), settings: Settings = Depends(get_settings)):
    setup_required = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
    row = security.session_user(conn, request.cookies.get(settings.cookie_name), settings)
    return {"setup_required": setup_required, "authenticated": row is not None,
            "username": row["username"] if row else None}


@router.post("/auth/setup")
def setup(body: sch.SetupIn, request: Request, response: Response, conn=Depends(get_conn),
          settings: Settings = Depends(get_settings)):
    ip = security.client_ip(request, settings)
    if not security.login_limiter.hit(f"ip:{ip}"):
        raise HTTPException(429, "Zu viele Versuche. Bitte später erneut.")
    if not settings.setup_token or not hmac.compare_digest(body.setup_token.encode(), settings.setup_token.encode()):
        security.audit(conn, "setup_denied", ip=ip)
        raise HTTPException(403, "Setup-Token ungültig")
    probs = security.password_problems(body.password, body.username)
    if probs:
        raise HTTPException(422, "; ".join(probs))
    with db.transaction(conn):
        if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] > 0:
            raise HTTPException(409, "Bereits eingerichtet")
        cur = conn.execute("INSERT INTO users (username, pw_hash, created_at) VALUES (?,?,?)",
                           (body.username, security.hash_password(body.password), security.iso(security.utcnow())))
        uid = cur.lastrowid
        svc.ensure_profile(conn, uid)
        token = security.new_session(conn, uid, settings, request.headers.get("user-agent"))
        security.audit(conn, "setup", user_id=uid, ip=ip)
    security.set_session_cookie(response, token, settings)
    return {"ok": True, "username": body.username}


@router.post("/auth/login")
def login(body: sch.LoginIn, request: Request, response: Response, conn=Depends(get_conn),
          settings: Settings = Depends(get_settings)):
    ip = security.client_ip(request, settings)
    if not security.login_limiter.hit(f"ip:{ip}"):
        raise HTTPException(429, "Zu viele Versuche. Bitte später erneut.")
    now = security.utcnow()
    error: tuple[int, str] | None = None
    with db.transaction(conn):  # failures must be committed too (lockout counter, audit)
        u = conn.execute("SELECT * FROM users WHERE username = ?", (body.username,)).fetchone()
        if u and u["locked_until"] and datetime.fromisoformat(u["locked_until"]) > now:
            security.verify_password(None, body.password)  # keep timing similar
            security.audit(conn, "login_locked", user_id=u["id"], ip=ip)
            error = (429, "Konto vorübergehend gesperrt. Bitte später erneut.")
        elif not security.verify_password(u["pw_hash"] if u else None, body.password):
            if u:
                failed = u["failed_logins"] + 1
                lock = security.lockout_seconds(failed)
                conn.execute("UPDATE users SET failed_logins=?, locked_until=? WHERE id=?",
                             (failed, security.iso(now + timedelta(seconds=lock)) if lock else None, u["id"]))
            security.audit(conn, "login_failed", user_id=u["id"] if u else None, ip=ip, detail=body.username[:40])
            error = (401, "Benutzername oder Passwort falsch")
        else:
            if security.needs_rehash(u["pw_hash"]):
                conn.execute("UPDATE users SET pw_hash=? WHERE id=?", (security.hash_password(body.password), u["id"]))
            conn.execute("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?", (u["id"],))
            token = security.new_session(conn, u["id"], settings, request.headers.get("user-agent"))
            security.audit(conn, "login", user_id=u["id"], ip=ip)
    if error:
        raise HTTPException(*error)
    security.set_session_cookie(response, token, settings)
    return {"ok": True, "username": u["username"]}


@router.post("/auth/logout")
def logout(response: Response, user: User = Depends(current_user), conn=Depends(get_conn),
           settings: Settings = Depends(get_settings)):
    conn.execute("DELETE FROM auth_sessions WHERE id=?", (user.sid,))
    security.clear_session_cookie(response, settings)
    return {"ok": True}


@router.post("/auth/logout-all")
def logout_all(response: Response, request: Request, user: User = Depends(current_user), conn=Depends(get_conn),
               settings: Settings = Depends(get_settings)):
    conn.execute("DELETE FROM auth_sessions WHERE user_id=?", (user.id,))
    security.audit(conn, "logout_all", user_id=user.id, ip=security.client_ip(request, settings))
    security.clear_session_cookie(response, settings)
    return {"ok": True}


@router.post("/auth/password")
def change_password(body: sch.PasswordIn, request: Request, response: Response, user: User = Depends(current_user),
                    conn=Depends(get_conn), settings: Settings = Depends(get_settings)):
    ip = security.client_ip(request, settings)
    if not security.login_limiter.hit(f"ip:{ip}"):
        raise HTTPException(429, "Zu viele Versuche.")
    u = conn.execute("SELECT pw_hash FROM users WHERE id=?", (user.id,)).fetchone()
    if not security.verify_password(u["pw_hash"], body.current_password):
        raise HTTPException(401, "Aktuelles Passwort falsch")
    probs = security.password_problems(body.new_password, user.username)
    if probs:
        raise HTTPException(422, "; ".join(probs))
    with db.transaction(conn):
        conn.execute("UPDATE users SET pw_hash=? WHERE id=?", (security.hash_password(body.new_password), user.id))
        conn.execute("DELETE FROM auth_sessions WHERE user_id=?", (user.id,))  # kill all other sessions
        token = security.new_session(conn, user.id, settings, request.headers.get("user-agent"))
        security.audit(conn, "password_changed", user_id=user.id, ip=ip)
    security.set_session_cookie(response, token, settings)
    return {"ok": True}


@router.get("/auth/sessions")
def sessions(user: User = Depends(current_user), conn=Depends(get_conn)):
    return [{"id": r["id"], "created_at": r["created_at"], "last_seen_at": r["last_seen_at"],
             "user_agent": r["user_agent"], "current": r["id"] == user.sid}
            for r in conn.execute("SELECT * FROM auth_sessions WHERE user_id=? ORDER BY last_seen_at DESC", (user.id,))]


# --------------------------------------------------------------------------
# Profile, catalog
# --------------------------------------------------------------------------
@router.get("/catalog")
def catalog(user: User = Depends(current_user)):
    return C.catalog_payload()


@router.get("/profile")
def get_profile(user: User = Depends(current_user), conn=Depends(get_conn)):
    return svc.get_profile(conn, user.id)


@router.put("/profile")
def put_profile(body: sch.ProfileIn, user: User = Depends(current_user), conn=Depends(get_conn)):
    with db.transaction(conn):
        return _wrap(lambda: svc.update_profile(conn, user.id, body.model_dump(exclude_none=True)))


# --------------------------------------------------------------------------
# Daily check-in and body metrics
# --------------------------------------------------------------------------
@router.put("/readiness/{day}")
def put_readiness(day: str, body: sch.ReadinessIn, user: User = Depends(current_user), conn=Depends(get_conn),
                  t: date = Depends(today)):
    d = _parse_date(day, t)
    with db.transaction(conn):
        return svc.put_readiness(conn, user.id, d, body.model_dump())


@router.put("/body/{day}")
def put_body(day: str, body: sch.BodyIn, user: User = Depends(current_user), conn=Depends(get_conn),
             t: date = Depends(today)):
    d = _parse_date(day, t)
    if body.weight_kg is None and body.waist_cm is None:
        raise HTTPException(422, "Kein Wert angegeben")
    with db.transaction(conn):
        svc.put_body(conn, user.id, d, body.weight_kg, body.waist_cm)
        return svc.body_summary(conn, user.id, t)


# --------------------------------------------------------------------------
# Plan & workouts
# --------------------------------------------------------------------------
@router.get("/today")
def get_today(user: User = Depends(current_user), conn=Depends(get_conn), t: date = Depends(today)):
    with db.transaction(conn):
        return svc.today_overview(conn, user.id, t)


@router.post("/workouts", status_code=201)
def create_workout(body: sch.WorkoutIn, user: User = Depends(current_user), conn=Depends(get_conn),
                   t: date = Depends(today)):
    with db.transaction(conn):
        return _wrap(lambda: svc.create_workout(conn, user.id, body.type, t))


@router.get("/workouts")
def list_workouts(limit: int = 50, user: User = Depends(current_user), conn=Depends(get_conn)):
    return svc.list_workouts(conn, user.id, max(1, min(limit, 500)))


@router.get("/workouts/{wid}")
def get_workout(wid: str, user: User = Depends(current_user), conn=Depends(get_conn)):
    return _wrap(lambda: svc.get_workout(conn, user.id, wid))


@router.put("/workouts/{wid}/sets/{set_id}")
def put_set(wid: str, set_id: str, body: sch.SetIn, user: User = Depends(current_user), conn=Depends(get_conn)):
    if not re.match(UUID_RE, set_id):
        raise HTTPException(422, "Ungültige Satz-ID")
    with db.transaction(conn):
        return _wrap(lambda: svc.upsert_set(conn, user.id, wid, set_id, body.model_dump()))


@router.delete("/workouts/{wid}/sets/{set_id}")
def delete_set(wid: str, set_id: str, user: User = Depends(current_user), conn=Depends(get_conn)):
    with db.transaction(conn):
        _wrap(lambda: svc.delete_set(conn, user.id, wid, set_id))
    return {"ok": True}


@router.post("/workouts/{wid}/finish")
def finish(wid: str, body: sch.FinishIn, user: User = Depends(current_user), conn=Depends(get_conn),
           t: date = Depends(today)):
    with db.transaction(conn):
        return _wrap(lambda: svc.finish_workout(conn, user.id, wid, body.session_rpe, body.duration_min,
                                                body.notes, t))


@router.post("/workouts/{wid}/abandon")
def abandon(wid: str, user: User = Depends(current_user), conn=Depends(get_conn)):
    with db.transaction(conn):
        _wrap(lambda: svc.abandon_workout(conn, user.id, wid))
    return {"ok": True}


@router.get("/progress")
def get_progress(user: User = Depends(current_user), conn=Depends(get_conn), t: date = Depends(today)):
    return svc.progress(conn, user.id, t)


# --------------------------------------------------------------------------
# Data export (data science)
# --------------------------------------------------------------------------
EXPORT_TABLES = {
    "workouts": "SELECT id, mesocycle_id, meso_week, date, type, status, started_at, finished_at, readiness_class,"
                " session_rpe, duration_min, notes, prescription_json, result_json FROM workouts WHERE user_id=?",
    "sets": "SELECT s.*, e.date AS workout_date, e.type AS workout_type FROM sets s JOIN workouts e"
            " ON e.id=s.workout_id WHERE s.user_id=?",
    "readiness": "SELECT * FROM readiness WHERE user_id=?",
    "body_metrics": "SELECT * FROM body_metrics WHERE user_id=?",
    "state_history": "SELECT * FROM state_history WHERE user_id=?",
    "benchmarks": "SELECT * FROM benchmarks WHERE user_id=?",
    "mesocycles": "SELECT * FROM mesocycles WHERE user_id=?",
}


@router.get("/export/{table}.csv")
def export_csv(table: str, user: User = Depends(current_user), conn=Depends(get_conn)):
    if table not in EXPORT_TABLES:
        raise HTTPException(404, "Unbekannte Tabelle")
    cur = conn.execute(EXPORT_TABLES[table] + " ORDER BY 1", (user.id,))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([c[0] for c in cur.description])
    for row in cur:
        w.writerow(["" if v is None else v for v in row])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="mfp_{table}.csv"'})


@router.get("/export/database.sqlite")
def export_db(user: User = Depends(current_user), conn=Depends(get_conn)):
    """Consistent snapshot via the SQLite online-backup API, without auth tables."""
    fd, name = tempfile.mkstemp(suffix=".sqlite3")
    os.close(fd)
    tmp = Path(name)
    dst = sqlite3.connect(tmp)
    conn.backup(dst)
    dst.execute("DELETE FROM auth_sessions")
    dst.execute("DELETE FROM audit_log")
    dst.execute("UPDATE users SET pw_hash='', failed_logins=0, locked_until=NULL")
    dst.commit()
    dst.execute("VACUUM")
    dst.close()
    return FileResponse(tmp, media_type="application/vnd.sqlite3", filename="myfintesspal.sqlite3",
                        background=BackgroundTask(tmp.unlink, missing_ok=True))


@router.get("/health")
def health():
    return {"ok": True}

