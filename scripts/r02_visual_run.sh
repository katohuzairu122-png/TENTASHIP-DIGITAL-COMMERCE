#!/usr/bin/env bash
# TCDC-MVP-FINAL R02: visual compliance capture on two FRESH local synthetic worlds. Loopback only; no deployment.
# Usage: scripts/r02_visual_run.sh <evidence-dir>
set -euo pipefail
out="${1:?evidence dir}"; l1="$(mktemp)"; l2="$(mktemp)"
node scripts/r02/serve.mjs approved seed checkout > "$l1" 2>&1 & p1=$!
node scripts/uat02/serve.mjs > "$l2" 2>&1 & p2=$!
trap 'kill $p1 $p2 2>/dev/null || true' EXIT
for i in $(seq 1 360); do grep -q '"checkout"' "$l1" && grep -q '^{"base"' "$l2" && break; sleep 0.5; done
sleep 3
if ! grep -q '^{"base"' "$l1" || ! grep -q '^{"base"' "$l2"; then echo '--- world 1 log ---'; head -c 3000 "$l1"; echo '--- world 2 log ---'; head -c 3000 "$l2"; exit 1; fi
base=$(grep -m1 '^{"base"' "$l1" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])")
export R02_CATALOGUE=$(grep -m1 '^{"catalogue"' "$l1" | python3 -c "import json,sys;print(json.load(sys.stdin)['catalogue'])")
python3 scripts/r02_visual_capture.py "$base" "$(grep -m1 '^{"base"' "$l2")" "$out"
