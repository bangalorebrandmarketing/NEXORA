#!/usr/bin/env bash
# Recreate the local test database: Supabase shim + every migration + seed.
# Uses a plain local Postgres (no Docker). Never point this at a real project.
set -euo pipefail
PGHOST="${PGHOST:-/tmp}" PGPORT="${PGPORT:-54322}" PGUSER="${PGUSER:-postgres}"
DB="${NEXORA_TEST_DB:-nexora_test}"
export PGHOST PGPORT PGUSER
cd "$(dirname "$0")/.."
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/db/supabase_shim.sql
for f in supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" || { echo "FAILED: $f"; exit 1; }
done
if [ "${WITH_SEED:-0}" = "1" ]; then psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/seed.sql; fi
echo "local database $DB ready"
