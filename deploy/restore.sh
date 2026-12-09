#!/usr/bin/env bash
# Restore a backup into the running stack. Usage: deploy/restore.sh backups/myfintesspal-XXXX.sqlite3.gz
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="$1"
read -r -p "Aktuelle Datenbank wird ÜBERSCHRIEBEN. Fortfahren? [ja/NEIN] " ok
[[ "$ok" == "ja" ]] || exit 1
docker compose stop app
# Remove stale WAL/SHM first, otherwise SQLite would replay them onto the restored file.
docker compose run --rm -T --entrypoint sh app -c "rm -f /data/myfintesspal.sqlite3-wal /data/myfintesspal.sqlite3-shm"
gunzip -c "$SRC" | docker compose run --rm -T --entrypoint python app -c \
  "import sys,shutil; shutil.copyfileobj(sys.stdin.buffer, open('/data/myfintesspal.sqlite3','wb'))"
docker compose start app
echo "Restored from $SRC"
