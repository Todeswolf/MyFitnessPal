"""ASGI entry point: API + static PWA from one process."""

from __future__ import annotations

import logging
import secrets

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from starlette.requests import Request

from . import db
from .api.routes import router
from .config import Settings, load_settings
from .security import SecurityMiddleware

log = logging.getLogger("myfintesspal")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    db.migrate(settings.db_path)
    app = FastAPI(title="MyFintessPal", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.add_middleware(SecurityMiddleware, settings=settings)
    app.include_router(router)

    conn = db.connect(settings.db_path)
    try:
        if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0:
            if not settings.setup_token:
                # Generate a one-time token and print it to the (local) logs only.
                object.__setattr__(settings, "setup_token", secrets.token_urlsafe(18))
            log.warning("No account yet. Setup token: %s", settings.setup_token)
    finally:
        conn.close()

    static = settings.static_dir

    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def spa(path: str, request: Request):
        if path.startswith("api/"):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        if path:
            f = (static / path).resolve()
            if f.is_file() and static.resolve() in f.parents:
                headers = {}
                if path.startswith("assets/"):
                    headers["Cache-Control"] = "public, max-age=31536000, immutable"
                elif path in ("sw.js", "manifest.webmanifest"):
                    headers["Cache-Control"] = "no-cache"
                return FileResponse(f, headers=headers)
        index = static / "index.html"
        if not index.is_file():
            return JSONResponse({"detail": "Frontend not built"}, status_code=503)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    return app


def app_factory() -> FastAPI:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    return create_app()
