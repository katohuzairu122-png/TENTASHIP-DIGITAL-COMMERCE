#!/usr/bin/env bash
# RFINAL: run one capture/acceptance script against a FRESH local synthetic world (rate limits are per world). Loopback only.
# Usage: scripts/rfinal_run.sh <script.py> <out-dir> [label] ; env TCDC_BROWSER, RFINAL_WIDTHS
set -euo pipefail
log="$(mktemp)"; node scripts/uat02/serve.mjs > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 90); do grep -q '"base"' "$log" && break; sleep 0.5; done
python3 "scripts/$1" "$(head -1 "$log")" "$2" "${3:-shot}"
