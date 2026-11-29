#!/usr/bin/env bash
# Chạy core + web trên máy này, không cần Docker (core/README.md §24).
#   cp .env.example .env && $EDITOR .env
#   scripts/dev.sh            # core (go build) + web (next dev) → http://localhost:3000
#   scripts/dev.sh --prod     # web: next build + standalone server (giống production)
# Dữ liệu: .dev/data (SQLite + master.key). Log: .dev/core.log, .dev/web.log. Ctrl-C dừng cả hai.
# Cần: Go 1.27+, Node 22 + pnpm, curl.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
prod=0
[ "${1:-}" = "--prod" ] && prod=1
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
else
  echo "warning: no .env (copy .env.example to .env); using dev defaults" >&2
fi
CORE_PORT="${BOXMES_CORE_PORT:-8080}"
WEB_PORT="${BOXMES_WEB_PORT:-3000}"
export BOXMES_DATA_DIR="${BOXMES_DATA_DIR:-$repo/.dev/data}"
export BOXMES_ADDR=":$CORE_PORT"
export BOXMES_ADMIN_KEY="${BOXMES_ADMIN_KEY:-bx_admin_dev}"
export BOXMES_DASHBOARD_URL="${BOXMES_DASHBOARD_URL:-http://localhost:$WEB_PORT}"
mkdir -p .dev "$BOXMES_DATA_DIR"
command -v go >/dev/null || { echo "go not found (Go 1.27+ required)" >&2; exit 2; }
command -v pnpm >/dev/null || { echo "pnpm not found (Node 22 + pnpm required)" >&2; exit 2; }

echo "building core …"
(cd core && go build -o bin/ ./cmd/...)
# boxd binaries served at /dl for T2 dial-in sandboxes
mkdir -p .dev/dist
for a in amd64 arm64; do
  [ -x ".dev/dist/boxd-linux-$a" ] || (cd core && CGO_ENABLED=0 GOOS=linux GOARCH=$a go build -trimpath -ldflags "-s -w" -o "../.dev/dist/boxd-linux-$a" ./cmd/boxd)
done
export BOXMES_DIST_DIR="${BOXMES_DIST_DIR:-$repo/.dev/dist}"

pids=()
cleanup() { for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null || true; }
trap cleanup EXIT INT TERM

core/bin/boxmes-core >.dev/core.log 2>&1 &
pids+=($!)
for _ in $(seq 1 60); do
  curl -fsS "http://127.0.0.1:$CORE_PORT/v1/health" >/dev/null 2>&1 && break
  sleep 0.5
done
curl -fsS "http://127.0.0.1:$CORE_PORT/v1/health" >/dev/null || { echo "core did not start — see .dev/core.log" >&2; tail -20 .dev/core.log >&2; exit 1; }
echo "core  : http://127.0.0.1:$CORE_PORT/v1  (log .dev/core.log)"

export BOXMES_API="http://127.0.0.1:$CORE_PORT/v1" BOXMES_MOCK=0
export NEXT_PUBLIC_BOXMES_API="${BOXMES_BROWSER_API:-http://localhost:$CORE_PORT/v1}"
export BOXMES_DASHBOARD_ORIGINS="$BOXMES_DASHBOARD_URL"
cd web
[ -d node_modules ] || pnpm install --frozen-lockfile
if [ "$prod" = 1 ]; then
  pnpm build
  mkdir -p .next/standalone/.next
  cp -r .next/static .next/standalone/.next/ && cp -r public .next/standalone/
  PORT="$WEB_PORT" HOSTNAME=0.0.0.0 node .next/standalone/server.js >"$repo/.dev/web.log" 2>&1 &
else
  pnpm exec next dev -p "$WEB_PORT" >"$repo/.dev/web.log" 2>&1 &
fi
pids+=($!)
cd "$repo"
for _ in $(seq 1 120); do
  curl -fsS -o /dev/null "http://127.0.0.1:$WEB_PORT/login" 2>/dev/null && break
  sleep 1
done
echo "web   : http://localhost:$WEB_PORT  (log .dev/web.log, real core — BOXMES_MOCK=0)"
if [ -n "${BOXMES_BOOTSTRAP_ADMIN_EMAIL:-}" ] && [ -n "${BOXMES_BOOTSTRAP_ADMIN_PASSWORD:-}" ]; then
  echo "login : $BOXMES_BOOTSTRAP_ADMIN_EMAIL (password from .env)"
else
  echo "login : sign up the first account on /signup (becomes platform admin), or use the admin key"
fi
echo "test  : core/scripts/sandbox-live-test.sh --dry-run   (then without --dry-run)"
echo "Ctrl-C to stop."
wait
