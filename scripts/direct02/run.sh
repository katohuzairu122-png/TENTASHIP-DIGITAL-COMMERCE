#!/usr/bin/env bash
# TCDC-UAT-01/02 direct merchant access + customer discovery acceptance on a fresh LOCAL synthetic world. Loopback only; no deployment.
# Usage: scripts/direct02/run.sh <evidence-dir> [browser] [acceptance-script]
set -euo pipefail
out="${1:?evidence dir}"; b="${2:-chromium}"
log="$(mktemp)"; node scripts/direct02/serve.mjs > "$log" 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
for i in $(seq 1 90); do grep -q '"base"' "$log" && break; sleep 0.5; done
grep -q '"base"' "$log" || { cat "$log"; exit 1; }
world="$(grep '"base"' "$log" | head -1)"
TCDC_BROWSER="$b" python3 "scripts/${3:-direct02_acceptance.py}" "$world" "$out/$b"
