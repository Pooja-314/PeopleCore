#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PeopleCore — Render Free-Tier Consolidated API Entrypoint (<= 512 MB RAM)
# ==============================================================================
# Runs inside a single Render Free Web Service:
#   1. Non-destructive `prisma migrate deploy`
#   2. Optional idempotent first-boot synthetic seed (only if AUTO_SEED_DEMO=true
#      AND Tenant table has 0 rows — never resets or overwrites existing data)
#   3. FastAPI Payroll Engine on 127.0.0.1:8001 (loopback-only, never public)
#   4. FastAPI Workforce Analytics on 127.0.0.1:8002 (loopback-only, never public)
#   5. Express API on 0.0.0.0:${PORT:-10000} (public Render HTTPS ingress)
#
# Supervision & Shutdown:
# - Tracks PIDs of all 3 critical processes.
# - Forwards SIGTERM/SIGINT cleanly to Express, Payroll, and Analytics so
#   Express runs server.close() + prisma.$disconnect() with zero orphans.
# - If any critical process exits unexpectedly, terminates the remaining
#   processes cleanly and exits non-zero (1) so Render restarts the container.
# ==============================================================================

export API_PORT="${PORT:-${API_PORT:-10000}}"
export PAYROLL_ENGINE_URL="http://127.0.0.1:8001"
export ANALYTICS_SERVICE_URL="http://127.0.0.1:8002"
export REDIS_ENABLED="${REDIS_ENABLED:-false}"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=224}"

PAYROLL_PID=""
ANALYTICS_PID=""
API_PID=""
SHUTTING_DOWN=0

shutdown_all() {
  if [ "$SHUTTING_DOWN" = "1" ]; then
    return 0
  fi
  SHUTTING_DOWN=1

  echo "[render-boot] Forwarding SIGTERM to all child processes..."
  for pid in "$API_PID" "$PAYROLL_PID" "$ANALYTICS_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done

  # Wait up to 10s for graceful termination (Express server.close + prisma.$disconnect)
  local waited=0
  while [ "$waited" -lt 20 ]; do
    local any_alive=0
    for pid in "$API_PID" "$PAYROLL_PID" "$ANALYTICS_PID"; do
      if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
        any_alive=1
      fi
    done
    if [ "$any_alive" = "0" ]; then
      break
    fi
    sleep 0.5
    waited=$((waited + 1))
  done

  # Force-kill any straggler to guarantee zero orphan processes
  for pid in "$API_PID" "$PAYROLL_PID" "$ANALYTICS_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      echo "[render-boot] Force-stopping remaining pid=$pid"
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done

  for pid in "$API_PID" "$PAYROLL_PID" "$ANALYTICS_PID"; do
    if [ -n "$pid" ]; then
      wait "$pid" 2>/dev/null || true
    fi
  done
  echo "[render-boot] All child processes terminated cleanly."
}

on_signal() {
  local sig="$1"
  echo "[render-boot] Received ${sig}; initiating graceful shutdown..."
  trap - SIGTERM SIGINT
  shutdown_all
  exit 0
}

trap 'on_signal SIGTERM' SIGTERM
trap 'on_signal SIGINT' SIGINT

mkdir -p "${STORAGE_LOCAL_DIR:-/tmp/peoplecore-documents}"

if [ -n "${DATABASE_URL:-}" ]; then
  echo "[render-boot] Applying Prisma migrations (non-destructive)..."
  npx --no-install prisma migrate deploy --schema=prisma/schema.prisma

  if [ "${AUTO_SEED_DEMO:-false}" = "true" ]; then
    TENANT_COUNT=$(node -e "const { PrismaClient } = require('@prisma/client'); const p = new PrismaClient(); p.tenant.count().then(c => { console.log(c); return p.\$disconnect(); }).catch(() => { console.log(-1); process.exit(0); });")
    if [ "$TENANT_COUNT" = "0" ]; then
      echo "[render-boot] Empty database detected; running synthetic demo seed..."
      npx --no-install tsx prisma/seed.ts
    else
      echo "[render-boot] Database already initialized (tenants=$TENANT_COUNT); skipping seed."
    fi
  fi
fi

echo "[render-boot] Starting loopback FastAPI Payroll Engine (127.0.0.1:8001)..."
(cd /app/services/payroll-engine && exec /opt/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001 --workers 1 --limit-concurrency 20 --log-level warning) &
PAYROLL_PID=$!

echo "[render-boot] Starting loopback FastAPI Workforce Analytics (127.0.0.1:8002)..."
(cd /app/services/workforce-analytics && exec /opt/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8002 --workers 1 --limit-concurrency 20 --log-level warning) &
ANALYTICS_PID=$!

# Wait up to 20s for internal FastAPI services to be ready
READY_FASTAPI=0
for _ in $(seq 1 40); do
  if /opt/venv/bin/python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health'); urllib.request.urlopen('http://127.0.0.1:8002/health')" 2>/dev/null; then
    READY_FASTAPI=1
    echo "[render-boot] Internal FastAPI services healthy."
    break
  fi
  sleep 0.5
done

if [ "$READY_FASTAPI" != "1" ]; then
  echo "[render-boot] ERROR: Internal FastAPI services failed to become healthy." >&2
  shutdown_all
  exit 1
fi

echo "[render-boot] Starting PeopleCore Express API on port ${API_PORT}..."
node /app/services/api/dist/server.js &
API_PID=$!

# Portable supervision loop: exit non-zero if any critical child dies unexpectedly
while [ "$SHUTTING_DOWN" = "0" ]; do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    echo "[render-boot] ERROR: Express API (pid=$API_PID) exited unexpectedly." >&2
    shutdown_all
    exit 1
  fi
  if ! kill -0 "$PAYROLL_PID" 2>/dev/null; then
    echo "[render-boot] ERROR: Payroll Engine (pid=$PAYROLL_PID) exited unexpectedly." >&2
    shutdown_all
    exit 1
  fi
  if ! kill -0 "$ANALYTICS_PID" 2>/dev/null; then
    echo "[render-boot] ERROR: Workforce Analytics (pid=$ANALYTICS_PID) exited unexpectedly." >&2
    shutdown_all
    exit 1
  fi
  sleep 1
done
