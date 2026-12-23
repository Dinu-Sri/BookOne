#!/bin/sh
set -e

echo "=== BookOne — Startup Init ==="
cd /app

# Make sure pnpm has a writable store + cache even when running as the
# unprivileged `nextjs` user inside the container.
export PNPM_HOME=/app/.pnpm-store
export npm_config_cache=/app/.cache/npm
export HOME=/app/.cache
export XDG_DATA_HOME=/app/.cache
export XDG_CONFIG_HOME=/app/.cache
export NEXT_TELEMETRY_DISABLED=1
export NODE_ENV=production
mkdir -p "$PNPM_HOME" "$npm_config_cache" "$XDG_DATA_HOME/drizzle-studio"

if [ -z "$DATABASE_URL" ]; then
  echo "ERROR: DATABASE_URL is not set. Refusing to start without DB."
  exit 1
fi

if [ "$BOOKONE_ENV" = "production" ]; then
  # The `prepare` service has updated the schema (docker/docker-compose.prod.yml); this login could not.
  echo "[1/1] Checking the production settings..."
  pnpm exec tsx scripts/production/check-web.ts
else
echo "[1/3] Waiting for Postgres & pushing Drizzle schema (additive only)..."
MIGRATE_OK=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  # Additive-only sync (packages/db/scripts/push-additive.ts). Never
  # `drizzle-kit push --force`: drizzle-kit 0.31 drops RLS policies, indexes and
  # SQL-only tables that the SQL migrations in step [2/3] own.
  if pnpm --dir packages/db exec tsx scripts/push-additive.ts; then
    echo "Schema push ok."
    MIGRATE_OK=1
    break
  fi
  echo "  Retry $i/10..."
  sleep 5
done

if [ "$MIGRATE_OK" != "1" ]; then
  echo "ERROR: additive schema push failed after retries. Signup will fail until tables exist."
  echo "Check DATABASE_URL (postgres://USER:PASSWORD@postgres:5432/DBNAME)."
fi

echo "[2/3] SQL migrations (packages/db/migrations/*.sql) — no seed..."
if ! pnpm exec tsx scripts/init-db.ts 2>&1; then
  echo "ERROR: init-db.ts reported a failure. Starting the app anyway so the ERP does not crash-loop."
  echo "Check the FAILED: line above. Additive features (styles, lots) may be incomplete until that SQL is fixed."
fi
fi

# The owner login is for the two steps above only; the web app never gets it (guide Step 12).
unset MIGRATION_DATABASE_URL

echo "[3/3] Starting BookOne web..."
exec pnpm --dir apps/web exec next start -H 0.0.0.0 -p 3100
