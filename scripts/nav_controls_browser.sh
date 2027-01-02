#!/usr/bin/env bash
# Run only on a disposable synthetic Worker. Usage: scripts/nav_controls_browser.sh <evidence-dir> <chromium|firefox|webkit>
set -euo pipefail
out="${1:?evidence dir}"; engine="${2:-chromium}"; mkdir -p "$out"; log="$(mktemp)"
node scripts/r02/serve.mjs approved > "$log" 2>&1 & pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -f "$log"' EXIT
for ((i=0;i<240;i++)); do grep -q '"base"' "$log" && break; kill -0 "$pid" 2>/dev/null || { echo "fixture failed" >&2; exit 1; }; sleep .5; done
python3 scripts/nav_controls_browser.py "$log" "$out" --engine "$engine"
