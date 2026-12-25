#!/usr/bin/env bash
# Restore test: restores a backup into a scratch database and checks it.
#   scripts/restore-check.sh <backup.dump> [source_db_url]
#   RESTORE_DB_URL  admin connection to a NON-production server where a scratch database may be created
#                   (default: local socket /tmp:54322). The scratch database is dropped afterwards unless KEEP=1.
# With a source URL, row counts of every public table are compared with the source.
set -euo pipefail
DUMP="${1:?Usage: restore-check.sh <backup.dump> [source_db_url]}"
SRC="${2:-}"
ADMIN="${RESTORE_DB_URL:-postgresql://postgres@/postgres?host=/tmp&port=54322}"
SCRATCH="nexora_restore_check_$(date +%s)"
[ -f "$DUMP.sha256" ] && sha256sum -c "$DUMP.sha256"
psql "$ADMIN" -q -v ON_ERROR_STOP=1 -c "create database $SCRATCH"
TARGET="$(echo "$ADMIN" | sed -E "s#/postgres(\?|$)#/$SCRATCH\1#")"
cleanup() { [ "${KEEP:-0}" = "1" ] || psql "$ADMIN" -q -c "drop database if exists $SCRATCH with (force)"; }
trap cleanup EXIT
# Roles (anon, authenticated, service_role) and extensions exist on any Supabase-compatible server.
psql "$TARGET" -q -c "drop schema public cascade"   # the dump recreates it
pg_restore --no-owner --exit-on-error --dbname="$TARGET" "$DUMP"
counts() { psql "$1" -At -c "select string_agg(format('%s=%s', relname, n_live), ',' order by relname) from (
  select c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text::bigint n_live
  from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind = 'r') t"; }
RESTORED="$(counts "$TARGET")"
NO_RLS="$(psql "$TARGET" -At -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity")"
[ "$NO_RLS" = "0" ] || { echo "FAIL: $NO_RLS public tables without RLS after restore"; exit 1; }
echo "restored tables: $(echo "$RESTORED" | tr ',' '\n' | wc -l), RLS intact"
if [ -n "$SRC" ]; then
  [ "$(counts "$SRC")" = "$RESTORED" ] && echo "row counts match the source" || { echo "FAIL: row counts differ from the source"; exit 1; }
fi
echo "restore check passed"
