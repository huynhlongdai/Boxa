#!/usr/bin/env bash
# Live test of every configured sandbox provider account (README §24).
#
#   core/scripts/sandbox-live-test.sh [--provider e2b,daytona] [--account <id|label>] [--keep] [--dry-run] [--json]
#
# For each account (env keys incl. <VAR>__<LABEL>, plus accounts added in the
# dashboard when the data dir + master key are readable): validate the key,
# list running sandboxes, check the template, create one tiny sandbox, run
# `echo ok`, write + read a file, time each step, then delete the sandbox
# (always — also on failure or Ctrl-C — unless --keep). Prints a PASS/FAIL
# table; exit 1 when an account fails. Never prints a key: accounts show a
# sha256 fingerprint only.
#
# Env: ENV_FILE (default: <repo>/.env, then core/.env), BOXMES_DATA_DIR
# (default core/data, or the compose volume when run inside the container),
# BIN (default core/bin/boxmes-core, built when missing).
# Inside docker compose:  docker compose exec core boxmes-core sandbox-check
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"   # core/
repo="$(cd "$here/.." && pwd)"
BIN="${BIN:-$here/bin/boxmes-core}"
if [ ! -x "$BIN" ]; then
  command -v go >/dev/null 2>&1 || { echo "go not found: install Go 1.27+ or run inside the container (docker compose exec core boxmes-core sandbox-check)" >&2; exit 2; }
  echo "building $BIN …" >&2
  (cd "$here" && go build -o "$BIN" ./cmd/boxmes-core)
fi
args=()
if [ -z "${ENV_FILE:-}" ]; then
  for f in "$repo/.env" "$here/.env"; do
    if [ -f "$f" ]; then ENV_FILE="$f"; break; fi
  done
fi
if [ -n "${ENV_FILE:-}" ]; then
  args+=(--env-file "$ENV_FILE")
fi
export BOXMES_DATA_DIR="${BOXMES_DATA_DIR:-$here/data}"
exec "$BIN" sandbox-check "${args[@]}" "$@"
