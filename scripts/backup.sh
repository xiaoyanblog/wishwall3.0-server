#!/bin/sh
# Daily backup of the Wish Wall database.
# Copies data/wishwall.db to backups/wishwall-YYYY-MM-DD.db and keeps
# only the newest 14 backups. Run by wishwall-backup.timer (see README),
# or manually any time:  sh scripts/backup.sh
set -e
APP_DIR="${WISHWALL_HOME:-/opt/wishwall}"
BACKUP_DIR="$APP_DIR/backups"
mkdir -p "$BACKUP_DIR"

# Flush WAL into the main file so a plain copy is complete.
if command -v python3 >/dev/null 2>&1; then
  python3 - "$APP_DIR/data/wishwall.db" <<'PY' || true
import sqlite3, sys
try:
    db = sqlite3.connect(sys.argv[1])
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.close()
except Exception:
    pass
PY
fi

cp "$APP_DIR/data/wishwall.db" "$BACKUP_DIR/wishwall-$(date +%F).db"
ls -t "$BACKUP_DIR"/wishwall-*.db | tail -n +15 | xargs -r rm -f
echo "Backup done: $BACKUP_DIR/wishwall-$(date +%F).db"
