#!/usr/bin/env bash
# TCDC-CUSTOMER-ORDER-R01 block 6: measure customer pages on a fresh local synthetic Worker. Usage: scripts/customer_order_perf.sh <evidence dir> [extra synthetic items, default 0] [runs]
set -euo pipefail
out="${1:?evidence dir}"; extra="${2:-0}"; runs="${3:-5}"; log="$(mktemp)"
R02_EXTRA_ITEMS="$extra" node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 240); do grep -q '"checkout"' "$log" && break; sleep 0.5; done
python3 scripts/customer_order_perf.py "$log" "$out" "$runs"
