#!/usr/bin/env bash
# Usage: scripts/customer_order_a11y.sh <evidence dir> [browsers...] (default chromium firefox webkit)
set -uo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("$@"); [ ${#browsers[@]} -eq 0 ] && browsers=(chromium firefox webkit); rc=0
for b in "${browsers[@]}"; do
  log="$(mktemp)"; node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 & pid=$!
  for i in $(seq 1 120); do grep -q '"checkout"' "$log" && break; sleep 0.5; done
  echo "== $b"; TCDC_BROWSER="$b" python3 scripts/customer_order_a11y.py "$log" "$out/$b" || rc=1
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true
done
exit $rc
