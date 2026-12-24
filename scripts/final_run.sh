#!/usr/bin/env bash
# TCDC-FINAL: run scripts/final_acceptance.py in each browser on a FRESH local synthetic Worker world. Loopback only; no provider, no deployment.
# Usage: scripts/final_run.sh <evidence-dir> [browsers...]
set -euo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("${@:-chromium}")
for b in "${browsers[@]}"; do
  log="$(mktemp)"; node scripts/r02/serve.mjs approved > "$log" 2>&1 & pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for i in $(seq 1 60); do grep -q '"base"' "$log" && break; sleep 0.5; done
  base=$(head -1 "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])")
  TCDC_BROWSER="$b" python3 scripts/final_acceptance.py "$base" "$out/$b"
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; trap - EXIT
done
