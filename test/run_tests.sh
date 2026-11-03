#!/usr/bin/env bash
# Spins up a throwaway PostgreSQL 16, applies the Supabase stub + migrations, runs the SQL tests.
# Usage: ./test/run_tests.sh   (needs postgresql-16 binaries; never as root)
set -euo pipefail
cd "$(dirname "$0")"
PGBIN=${PGBIN:-/usr/lib/postgresql/16/bin}
export PGHOST=$(mktemp -d) PGPORT=5498
"$PGBIN/initdb" -D "$PGHOST/data" -A trust -U postgres >/dev/null
"$PGBIN/pg_ctl" -D "$PGHOST/data" -o "-k $PGHOST -p $PGPORT -c listen_addresses=" -l "$PGHOST/log" -w start >/dev/null
trap '"$PGBIN/pg_ctl" -D "$PGHOST/data" -m fast stop >/dev/null; rm -rf "$PGHOST"' EXIT
P="psql -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database raanny"
$P -d raanny -f supabase_stub.sql
for m in ../supabase/migrations/*.sql; do $P -d raanny -f "$m"; done
source ./tests.list
for t in "${TESTS[@]}"; do $P -d raanny -t -f "$t" 2>&1 | grep -E "ok -|ERROR|FAIL|ALL_"; done
