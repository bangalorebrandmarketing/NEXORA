#!/usr/bin/env bash
# Database backup (independent of Storage backups). Dumps the schemas NEXORA owns plus Supabase auth
# users, in pg_dump custom format, with a SHA-256 checksum next to it.
#   SUPABASE_DB_URL  direct Postgres connection string (Supabase: Project Settings > Database), never committed
#   BACKUP_DIR       where to write (default ./backups); copy the result to encrypted off-site storage
# Run with the same major pg_dump version as the server (Supabase Postgres 15/17: check before use).
set -euo pipefail
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL}"
DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$DIR/nexora-db-$STAMP.dump"
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges \
  --schema=public --schema=app --schema=auth --schema=storage --file="$OUT"
sha256sum "$OUT" > "$OUT.sha256"
pg_restore --list "$OUT" > /dev/null   # the archive is readable
echo "backup written: $OUT ($(du -h "$OUT" | cut -f1))"
