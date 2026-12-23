#!/bin/sh
# Service `prepare` of docker/docker-compose.prod.yml: database logins and schema, before the web app starts.
set -e
cd /app
export PNPM_HOME=/app/.pnpm-store npm_config_cache=/app/.cache/npm HOME=/app/.cache XDG_DATA_HOME=/app/.cache XDG_CONFIG_HOME=/app/.cache
export NODE_ENV=production
mkdir -p "$PNPM_HOME" "$npm_config_cache" "$XDG_DATA_HOME/drizzle-studio"
exec pnpm exec tsx scripts/production/prepare.ts
