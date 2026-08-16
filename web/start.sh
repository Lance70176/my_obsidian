#!/bin/bash
# Run MyObsidian Web in the foreground — handy for a quick try before
# committing to the LaunchAgent.
#
#   ./start.sh ~/Obsidian
#   MYOB_WEB_PORT=9000 ./start.sh ~/Obsidian
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VAULT="${1:-${MYOB_VAULT:-}}"

if [[ -z "$VAULT" ]]; then
  echo "用法:$0 /path/to/vault" >&2
  exit 1
fi

export MYOB_VAULT="$(cd "$VAULT" && pwd)"
exec node "$ROOT/web/server.js"
