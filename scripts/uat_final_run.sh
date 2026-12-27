#!/usr/bin/env bash
# TCDC-UAT-FINAL-R01: fresh local synthetic Worker per browser; loopback only. Not a hosted or device test.
set -euo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("${@:-chromium}")
for b in "${browsers[@]}"; do
  log="$(mktemp)"; node scripts/r02/serve.mjs approved seed > "$log" 2>&1 & pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for i in $(seq 1 90); do [ "$(wc -l < "$log")" -ge 2 ] && break; sleep 0.5; done
  base=$(head -1 "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])")
  cat=$(sed -n 2p "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['catalogue'])")
  TCDC_BROWSER="$b" python3 scripts/uat_final_browser.py "$base" "$cat" "$out/$b"
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; trap - EXIT
done
