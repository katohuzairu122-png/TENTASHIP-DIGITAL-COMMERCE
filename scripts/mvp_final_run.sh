#!/usr/bin/env bash
# TCDC-MVP-FINAL: browser check of the Help and safety page on a FRESH local synthetic Worker world. Loopback only.
# Usage: scripts/mvp_final_run.sh <evidence-dir>
set -euo pipefail
out="${1:?evidence dir}"; log="$(mktemp)"
node scripts/r02/serve.mjs approved > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 60); do grep -q '"base"' "$log" && break; sleep 0.5; done
base=$(head -1 "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])")
python3 scripts/mvp_final_help_acceptance.py "$base" "$out"
