"""Authentication and HTTP hardening.

* Passwords: Argon2id (argon2-cffi defaults = RFC 9106 "low memory" profile,
  fine for a Raspberry Pi 4), transparent rehash on parameter upgrades.
* Sessions: 256-bit random token in a HttpOnly/Secure/SameSite=Strict
  ``__Host-`` cookie; only its SHA-256 is stored, so a DB leak does not
  leak live sessions.
* CSRF: SameSite=Strict + mandatory custom header on state-changing requests
  (a cross-site form cannot set it; a cross-site fetch would need a CORS
  preflight, which we never grant) + Origin check.
* Brute force: per-IP sliding window + per-account exponential lockout.
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import threading
import time
from collections import deque
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from .config import Settings

_ph = PasswordHasher()
_DUMMY_HASH = _ph.hash("timing-equaliser-" + secrets.token_hex(8))

CSRF_HEADER = "x-mfp-csrf"
MIN_PASSWORD_LEN = 12


def utcnow() -> datetime:
    return datetime.now(UTC)


def iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat(timespec="seconds")


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(stored: str | None, pw: str) -> bool:
    try:
        return _ph.verify(stored or _DUMMY_HASH, pw) and stored is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(stored: str) -> bool:
    return _ph.check_needs_rehash(stored)


def password_problems(pw: str, username: str) -> list[str]:
    probs = []
    if len(pw) < MIN_PASSWORD_LEN:
        probs.append(f"Mindestens {MIN_PASSWORD_LEN} Zeichen")
    if len(pw) > 256:
        probs.append("Höchstens 256 Zeichen")
    if username and username.lower() in pw.lower():
        probs.append("Passwort darf den Benutzernamen nicht enthalten")
    if len(set(pw)) < 5:
        probs.append("Zu wenig unterschiedliche Zeichen")
    return probs


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_session(conn: sqlite3.Connection, user_id: int, settings: Settings, user_agent: str | None) -> str:
    token = secrets.token_urlsafe(32)
    now = utcnow()
    conn.execute(
        "INSERT INTO auth_sessions (user_id, token_hash, created_at, expires_at, last_seen_at, user_agent)"
        " VALUES (?,?,?,?,?,?)",
        (user_id, token_hash(token), iso(now), iso(now + timedelta(days=settings.session_days)), iso(now),
         (user_agent or "")[:200]),
    )
    return token


def session_user(conn: sqlite3.Connection, token: str | None, settings: Settings) -> sqlite3.Row | None:
    if not token or len(token) > 100:
        return None
    row = conn.execute(
        "SELECT s.id AS sid, s.expires_at, s.last_seen_at, u.id, u.username FROM auth_sessions s"
        " JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
        (token_hash(token),),
    ).fetchone()
    if row is None:
        return None
    now = utcnow()
    if datetime.fromisoformat(row["expires_at"]) <= now:
        conn.execute("DELETE FROM auth_sessions WHERE id = ?", (row["sid"],))
        return None
    # Sliding expiry, at most one write per hour.
    if now - datetime.fromisoformat(row["last_seen_at"]) > timedelta(hours=1):
        conn.execute("UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?",
                     (iso(now), iso(now + timedelta(days=settings.session_days)), row["sid"]))
    return row


def set_session_cookie(resp: Response, token: str, settings: Settings) -> None:
    resp.set_cookie(settings.cookie_name, token, max_age=settings.session_days * 86400, path="/",
                    secure=settings.cookie_secure, httponly=True, samesite="strict")


def clear_session_cookie(resp: Response, settings: Settings) -> None:
    resp.delete_cookie(settings.cookie_name, path="/", secure=settings.cookie_secure, httponly=True,
                       samesite="strict")


def audit(conn: sqlite3.Connection, event: str, *, user_id: int | None = None, ip: str | None = None,
          detail: str | None = None) -> None:
    conn.execute("INSERT INTO audit_log (ts, user_id, event, ip, detail) VALUES (?,?,?,?,?)",
                 (iso(utcnow()), user_id, event, ip, (detail or "")[:500]))


# --------------------------------------------------------------------------
# Rate limiting
# --------------------------------------------------------------------------
class SlidingWindowLimiter:
    def __init__(self, limit: int, window_s: float):
        self.limit, self.window = limit, window_s
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str) -> bool:
        """Register an attempt; returns False if over the limit."""
        now = time.monotonic()
        with self._lock:
            q = self._hits.setdefault(key, deque())
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            if len(self._hits) > 10_000:  # bound memory
                self._hits = {k: v for k, v in self._hits.items() if v}
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


login_limiter = SlidingWindowLimiter(limit=10, window_s=15 * 60)


def lockout_seconds(failed: int) -> int:
    """0 for the first 4 failures, then 60 s doubling up to 1 h."""
    if failed < 5:
        return 0
    return min(3600, 60 * 2 ** (failed - 5))


def client_ip(request: Request, settings: Settings) -> str:
    if settings.trust_proxy_header:
        v = request.headers.get(settings.trust_proxy_header)
        if v:
            return v.split(",")[0].strip()[:64]
    return request.client.host if request.client else "unknown"


# --------------------------------------------------------------------------
# Middleware
# --------------------------------------------------------------------------
CSP = ("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
       "font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")


class SecurityMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, settings: Settings):
        super().__init__(app)
        self.settings = settings

    def _origin_ok(self, request: Request) -> bool:
        origin = request.headers.get("origin")
        if not origin:
            return True  # same-origin fetches from older engines may omit it; header check still applies
        if origin.rstrip("/") in self.settings.allowed_origins:
            return True
        host = request.headers.get("host", "")
        return urlsplit(origin).netloc == host

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get(CSRF_HEADER) != "1" or not self._origin_ok(request):
                return JSONResponse({"detail": "CSRF-Prüfung fehlgeschlagen"}, status_code=403)
        if request.method == "OPTIONS":
            return Response(status_code=405)
        resp = await call_next(request)
        h = resp.headers
        h["Content-Security-Policy"] = CSP
        h["X-Content-Type-Options"] = "nosniff"
        h["X-Frame-Options"] = "DENY"
        h["Referrer-Policy"] = "no-referrer"
        h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
        h["Cross-Origin-Opener-Policy"] = "same-origin"
        h["Cross-Origin-Resource-Policy"] = "same-origin"
        if self.settings.cookie_secure:
            h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        if path.startswith("/api/"):
            h["Cache-Control"] = "no-store"
        return resp
