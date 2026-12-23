#!/usr/bin/env bash
# NEW-TDC-R03: accepted-quotation checkout + request thread on a fresh local synthetic Worker per browser. Loopback only.
set -euo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("${@:-chromium}")
for b in "${browsers[@]}"; do
  log="$(mktemp)"; node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 & pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for i in $(seq 1 90); do grep -q '"checkout"' "$log" && break; sleep 0.5; done
  base=$(head -1 "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])")
  read -r cat rid sec <<<"$(tail -1 "$log" | python3 -c "import json,sys;c=json.load(sys.stdin)['checkout'];print(c['catalogue'],c['request'],c['secret'])")"
  TCDC_BROWSER="$b" python3 scripts/r03_checkout_acceptance.py "$base" "$cat" "$rid" "$sec" "$out/$b"
  kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; trap - EXIT
done
