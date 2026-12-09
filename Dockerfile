# syntax=docker/dockerfile:1
# Multi-arch (linux/arm64 for Raspberry Pi 4, amd64 for dev). Build on the Pi:
#   docker compose build
# ---------------------------------------------------------------- frontend
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY backend/tests/fixtures /backend/tests/fixtures
RUN npm run build && npx vitest run

# ----------------------------------------------------------------- backend
FROM python:3.12-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    MFP_DATA_DIR=/data MFP_STATIC_DIR=/app/static MFP_COOKIE_SECURE=1
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-compile -r requirements.txt \
 && groupadd -g 10001 mfp && useradd -u 10001 -g mfp -M -s /usr/sbin/nologin mfp \
 && mkdir -p /data && chown mfp:mfp /data
COPY backend/app ./app
COPY --from=web /web/dist ./static
USER mfp
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=4).status==200 else 1)"
CMD ["python", "-m", "uvicorn", "app.main:app_factory", "--factory", "--host", "0.0.0.0", "--port", "8000", \
     "--no-server-header", "--workers", "1", "--timeout-graceful-shutdown", "10"]
