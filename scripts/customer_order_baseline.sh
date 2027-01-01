#!/usr/bin/env bash
# TCDC-CUSTOMER-ORDER-R01 block 1: run the customer ordering baseline on a fresh local synthetic Worker per browser. Loopback only.
# Usage: scripts/customer_order_baseline.sh <evidence dir> [chromium firefox webkit]
set -euo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("${@:-chromium}"); rc=0
for b in "${browsers[@]}"; do
  log="$(mktemp)"; node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 & pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for i in $(seq 1 90); do grep -q '"checkout"' "$log" && break; sleep 0.5; done
  TCDC_BROWSER="$b" python3 scripts/customer_order_baseline.py "$log" "$out/$b" || rc=1
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; trap - EXIT
done
exit $rc
