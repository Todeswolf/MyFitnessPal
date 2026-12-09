"""Runtime configuration from environment variables (12-factor)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None:
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    static_dir: Path
    cookie_secure: bool
    session_days: int
    setup_token: str | None
    trust_proxy_header: str | None  # e.g. "CF-Connecting-IP" behind Cloudflare Tunnel
    allowed_origins: tuple[str, ...]
    timezone: str

    @property
    def db_path(self) -> Path:
        return self.data_dir / "myfintesspal.sqlite3"

    @property
    def cookie_name(self) -> str:
        # __Host- prefix: Secure, Path=/, no Domain -> cannot be set by subdomains.
        return "__Host-mfp_session" if self.cookie_secure else "mfp_session"


def load_settings() -> Settings:
    base = Path(__file__).resolve().parent.parent
    origins = tuple(o.strip().rstrip("/") for o in os.environ.get("MFP_ALLOWED_ORIGINS", "").split(",") if o.strip())
    return Settings(
        data_dir=Path(os.environ.get("MFP_DATA_DIR", base / "data")),
        static_dir=Path(os.environ.get("MFP_STATIC_DIR", base.parent / "frontend" / "dist")),
        cookie_secure=_bool("MFP_COOKIE_SECURE", True),
        session_days=int(os.environ.get("MFP_SESSION_DAYS", "30")),
        setup_token=os.environ.get("MFP_SETUP_TOKEN") or None,
        trust_proxy_header=os.environ.get("MFP_TRUST_PROXY_HEADER") or None,
        allowed_origins=origins,
        timezone=os.environ.get("MFP_TZ", "Europe/Berlin"),
    )
