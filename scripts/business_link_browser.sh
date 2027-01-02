#!/usr/bin/env bash
# Run only on a disposable synthetic Worker. No writes to a live environment.
set -euo pipefail
out="${1:?evidence output directory required}"
engine="${2:-chromium}"
case "$engine" in chromium|firefox|webkit) ;; *) echo "Invalid engine" >&2; exit 2;; esac
mkdir -p "$out"
log="$(mktemp)"
node scripts/r02/serve.mjs approved seed checkout > "$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -f "$log"' EXIT
for ((i=0;i<360;i++)); do
  if grep -q '^{"checkout"' "$log"; then break; fi
  if ! kill -0 "$pid" 2>/dev/null; then echo "Synthetic fixture failed to start; check local dependencies." >&2; exit 1; fi
  sleep .5
done
grep -q '^{"checkout"' "$log" || { echo "Synthetic fixture readiness timeout." >&2; exit 1; }
python3 scripts/business_link_browser.py "$log" "$out" --engine "$engine"
