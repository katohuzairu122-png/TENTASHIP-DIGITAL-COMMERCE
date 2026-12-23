#!/usr/bin/env bash
# TCDC-UAT-02: run the merchant + customer + administrator acceptance on a FRESH local synthetic world. Loopback only; no deployment.
# Usage: scripts/uat02/run.sh <evidence-dir> [browser]
set -euo pipefail
out="${1:?evidence dir}"; b="${2:-chromium}"
log="$(mktemp)"; node scripts/uat02/serve.mjs > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 90); do grep -q '"base"' "$log" && break; sleep 0.5; done
world="$(head -1 "$log")"
TCDC_BROWSER="$b" python3 scripts/uat02_acceptance.py "$world" "$out/$b"
