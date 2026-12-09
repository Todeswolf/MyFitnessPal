#!/usr/bin/env bash
# Consistent online backup of the SQLite DB (SQLite backup API, safe while running).
# Usage: deploy/backup.sh [backup_dir]      (run from the repo root, e.g. via systemd timer)
# Optional: export AGE_RECIPIENT=age1...  -> backups are encrypted with `age` (recommended
# before copying them off the Pi, e.g. to a NAS or cloud drive).
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="${1:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
mkdir -p "$DIR"
chmod 700 "$DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

docker compose exec -T app python - > "$TMP" <<'PY'
import os, sqlite3, sys, tempfile
src = sqlite3.connect("/data/myfintesspal.sqlite3")
fd, p = tempfile.mkstemp(dir="/tmp"); os.close(fd)
dst = sqlite3.connect(p); src.backup(dst); dst.close(); src.close()
with open(p, "rb") as f:
    sys.stdout.buffer.write(f.read())
os.unlink(p)
PY

python3 - "$TMP" <<'PY'
import sqlite3, sys
r = sqlite3.connect(sys.argv[1]).execute("PRAGMA integrity_check").fetchone()[0]
sys.exit(0 if r == "ok" else f"integrity_check failed: {r}")
PY

OUT="$DIR/myfintesspal-$STAMP.sqlite3.gz"
gzip -c "$TMP" > "$OUT"
if [[ -n "${AGE_RECIPIENT:-}" ]]; then
  age -r "$AGE_RECIPIENT" -o "$OUT.age" "$OUT" && rm -f "$OUT"
  OUT="$OUT.age"
fi
chmod 600 "$OUT"
find "$DIR" -name 'myfintesspal-*.sqlite3.gz*' -mtime +"$KEEP_DAYS" -delete
echo "Backup written: $OUT"
