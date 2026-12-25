#!/usr/bin/env bash
# TCDC-UAT-04 Batch 3: browser acceptance on two fresh local synthetic Workers per browser (approved business, and a business still waiting for its first approval).
# Usage: scripts/uat04_batch3_run.sh <evidence-dir> [browsers...]. Loopback only; no network, no provider, no deployment.
set -euo pipefail
out="${1:?evidence dir}"; shift || true; browsers=("${@:-chromium}")
start(){ log="$(mktemp)"; node scripts/r02/serve.mjs $1 > "$log" 2>&1 & echo $! > "$log.pid"; for i in $(seq 1 60); do grep -q '"base"' "$log" && break; sleep 0.5; done; head -1 "$log" | python3 -c "import json,sys;print(json.load(sys.stdin)['base'])"; echo "$log.pid" >&2; }
for b in "${browsers[@]}"; do
  a=$(mktemp); u=$(mktemp)
  base_a=$(start approved 2>"$a"); base_u=$(start unapproved 2>"$u")
  trap 'kill $(cat "$(cat $a)") $(cat "$(cat $u)") 2>/dev/null || true' EXIT
  TCDC_BROWSER="$b" python3 scripts/uat04_batch3_acceptance.py "$base_a" "$base_u" "$out/$b"
  kill $(cat "$(cat $a)") $(cat "$(cat $u)") 2>/dev/null || true; trap - EXIT
done
