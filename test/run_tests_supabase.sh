#!/usr/bin/env bash
# Runs the SQL tests against the local Supabase database (real auth schema and roles).
# Usage: supabase db reset && test/run_tests_supabase.sh
set -euo pipefail
cd "$(dirname "$0")"
export PGHOST=${PGHOST:-127.0.0.1} PGPORT=${PGPORT:-54322} PGUSER=${PGUSER:-postgres} \
       PGPASSWORD=${PGPASSWORD:-postgres} PGDATABASE=${PGDATABASE:-postgres}
source ./tests.list
for t in "${TESTS[@]}"; do
  psql -v ON_ERROR_STOP=1 -q -t -f "$t" 2>&1 | grep -E "ok -|ERROR|FAIL|ALL_"
done
