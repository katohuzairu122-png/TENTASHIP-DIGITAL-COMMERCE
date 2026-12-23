#!/usr/bin/env bash
# TCDC-UAT-01/02 customer transaction acceptance on a fresh LOCAL synthetic world. Usage: scripts/customer03_run.sh <evidence-dir> [browser]
set -euo pipefail
out="${1:?evidence dir}"; b="${2:-chromium}"; log="$(mktemp)"
node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 90); do grep -q '"checkout"' "$log" && break; sleep 0.5; done
base=$(head -1 "$log" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['base'],d['business'])")
read -r cat rid sec rid2 <<<"$(tail -1 "$log" | python3 -c "import json,sys;c=json.load(sys.stdin)['checkout'];print(c['catalogue'],c['request'],c['secret'],c['request2'])")"
set -- $base
REQ2="$rid2" TCDC_BROWSER="$b" python3 scripts/customer03_acceptance.py "$1" "$2" "$cat" "$rid" "$sec" "$out/$b"
