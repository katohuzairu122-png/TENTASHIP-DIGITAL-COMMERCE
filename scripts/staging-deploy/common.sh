# shellcheck shell=bash
# TCDC staging deployment — shared, NON-interactive helpers for the owner-authorized GitHub Actions workflow (and its local fake-Wrangler test).
# Contains no secret. Credentials (CLOUDFLARE_API_TOKEN, TCDC_NAMESPACE, TCDC_ACCESS_AUD) arrive only as environment secrets at run time and are never echoed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PIN_FILE="${RELEASE_PIN_FILE:-$HERE/../staging-exec-final/RELEASE.pin}"
# shellcheck disable=SC1090
source "$PIN_FILE"
case "${SOURCE_COMMIT:-UNSET}" in UNSET*|"") echo "STOP: RELEASE.pin is not filled in; nothing may be deployed" >&2; exit 1;; esac
[[ "$SOURCE_COMMIT" =~ ^[0-9a-f]{40}$ && "$BUNDLE_SHA256" =~ ^[0-9a-f]{64}$ && "$ASSET_COUNT" =~ ^[0-9]+$ && "$MIGRATION_0044_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0046_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0045_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0047_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0048_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0049_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0050_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0051_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0052_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "STOP: RELEASE.pin has malformed values" >&2; exit 1; }
export SOURCE_COMMIT BUNDLE_SHA256 ASSET_COUNT MIGRATION_0044_SHA256 MIGRATION_0045_SHA256 MIGRATION_0046_SHA256 MIGRATION_0047_SHA256 MIGRATION_0048_SHA256 MIGRATION_0049_SHA256 MIGRATION_0050_SHA256 MIGRATION_0051_SHA256 MIGRATION_0052_SHA256
: "${RUN_DIR:?RUN_DIR (private work and evidence folder) is required}"; : "${SRC_DIR:?SRC_DIR (checkout of the pinned source commit) is required}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-b0ca727d821092e2e14720223ac07edb}"
export DB_NAME=tentaship-commerce-db-staging WORKER=tentaship-commerce-staging HOST=commerce-staging.tentaship.com WRANGLER_SEND_METRICS=false CI=1
EXPECTED_BEFORE=43; MID_COUNTS="46 47 48 49 50 51"; EXPECTED_AFTER=52; LAST_BEFORE=0043_free_onboarding.sql; LAST_AFTER=0052_followers_brand.sql
MIGRATIONS=(0044_session_policy.sql 0045_media_cleanup.sql 0046_trust_support.sql 0047_capacity.sql 0048_promotions.sql 0049_email_delivery.sql 0050_r03_profile_notices.sql 0051_order_limits_notifications.sql 0052_followers_brand.sql); PIN_OF(){ case "$1" in 0044_*) echo "$MIGRATION_0044_SHA256";; 0045_*) echo "$MIGRATION_0045_SHA256";; 0046_*) echo "$MIGRATION_0046_SHA256";; 0047_*) echo "$MIGRATION_0047_SHA256";; 0048_*) echo "$MIGRATION_0048_SHA256";; 0049_*) echo "$MIGRATION_0049_SHA256";; 0050_*) echo "$MIGRATION_0050_SHA256";; 0051_*) echo "$MIGRATION_0051_SHA256";; 0052_*) echo "$MIGRATION_0052_SHA256";; esac; }
# A saved secret often carries a pasted trailing newline or space; leading/trailing whitespace is removed (check_inputs.mjs reports it and enforces the strict format).
TRIM_NOTES=""; for _v in TCDC_NAMESPACE TCDC_ACCESS_AUD CLOUDFLARE_API_TOKEN; do if [ -n "${!_v:-}" ]; then _o="${!_v}"; _t="${_o#"${_o%%[![:space:]]*}"}"; _t="${_t%"${_t##*[![:space:]]}"}"; [ "$_o" = "$_t" ] || TRIM_NOTES="$TRIM_NOTES $_v:$(( ${#_o} - ${#_t} ))"; export "$_v=$_t"; fi; done
mkdir -p "$RUN_DIR"; touch "$RUN_DIR/wrangler.err"; EVIDENCE="$RUN_DIR/EVIDENCE.txt"; touch "$EVIDENCE"
WR(){ ${WRANGLER_CMD:-npx --yes wrangler@4.176.0} "$@"; }
say(){ printf '\n== %s\n' "$*"; }
ok(){ printf '   OK   %s\n' "$*"; printf 'OK   %s\n' "$*" >>"$EVIDENCE"; }
die(){ local tail=""; printf '\nSTOP: %s\n' "$*" >&2; printf 'STOP %s\n' "$*" >>"$EVIDENCE"
  # A bare "not the expected value" message hides the real cause when Wrangler itself failed: show its last (redacted) messages too.
  if [ -s "$RUN_DIR/wrangler.err" ]; then tail="$(tail -n 8 "$RUN_DIR/wrangler.err" | redact)"; echo "--- last Wrangler messages (redacted):" >&2; echo "$tail" >&2; { echo "--- last Wrangler messages (redacted):"; echo "$tail"; } >>"$RUN_DIR/failure.redacted.log"; fi; exit 1; }
lit(){ printf '%s' "$1" | sed 's/[][\.*^$/|]/\\&/g'; }
# Exact-value redaction first (Actions masks only the live log, not uploaded files), then any 32/64-hex identifier.
redact(){ # exact-value redaction (multi-line values are handled token by token), then any 32/64-hex identifier
  # Wrangler may print even partial recipient identities in a dry run. Suppress raw output whenever pilot email is enabled.
  if [ "${TCDC_PILOT_EMAIL_ENABLED:-}" = true ]; then cat >/dev/null; printf '%s\n' '<pilot email diagnostic withheld>'; return; fi
  # Wrangler prints long variable values TRUNCATED ("first 40 characters..."), which an exact-value match misses: also remove any run that starts with the first 12 characters.
  local e="" t; for t in ${TCDC_ACCESS_AUD:-}; do [ "${#t}" -ge 8 ] && e="${e}s/$(lit "$t")/<redacted-aud>/g;"; [ "${#t}" -ge 12 ] && e="${e}s/$(lit "${t:0:12}")[A-Za-z0-9._-]*/<redacted-aud>/g;"; done; for t in ${TCDC_NAMESPACE:-}; do [ "${#t}" -ge 8 ] && e="${e}s/$(lit "$t")/<redacted-ns>/g;"; [ "${#t}" -ge 12 ] && e="${e}s/$(lit "${t:0:12}")[A-Za-z0-9._-]*/<redacted-ns>/g;"; done
  sed -E "${e}"'s/\b[a-f0-9]{64}\b/<redacted64>/g; s/\b[a-f0-9]{32}\b/<redacted32>/g'; }
# Actionable, redacted diagnostics for any unexpected command failure (set -e): names the script, line and command and shows the last Wrangler messages.
# Exact secret values and 32/64-hex identifiers are redacted first. Also written to failure.redacted.log, which the workflow uploads as evidence.
on_err(){ local rc=$? line="${BASH_LINENO[0]}" cmd="$BASH_COMMAND" msg tail; trap - ERR
  msg="STOP: step failed (exit $rc) at $(basename "${BASH_SOURCE[1]:-$0}"):$line while running: $(printf '%s' "$cmd" | redact | head -c 300)"
  tail=""; if [ -s "$RUN_DIR/wrangler.err" ]; then tail="$(tail -n 20 "$RUN_DIR/wrangler.err" | redact)"; fi
  { echo; echo "$msg"; [ -z "$tail" ] || { echo "--- last Wrangler messages (redacted):"; echo "$tail"; }; } | tee -a "$RUN_DIR/failure.redacted.log" >&2
  printf 'STOP %s\n' "$msg" >>"$EVIDENCE"; echo "::error title=Staging step failed::$msg" >&2; exit "$rc"; }
set -E; trap on_err ERR
# ---- D1 access. Every query writes Wrangler's STDOUT to a file and its stderr to wrangler.err; the exit status is checked BEFORE anything is parsed, and the
# parser (d1json.mjs) reads that file, never a pipe. A failed or unusable response therefore stops with one actionable, redacted message (the real cause:
# Wrangler's own error text, which with --json is printed on STDOUT), and nothing downstream ever parses it. Use qrows/qfield via an assignment:
#   v=$(qfield "SELECT ..." n) || die ...   (never inside "[ $(...) = x ]", where a failure would be masked).
D1_OUT="$RUN_DIR/d1.out"; D1_ERR="$RUN_DIR/d1.parse.err"; HERE="${HERE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
q_fail(){ # $1 reason  $2 statement (first 200 characters are shown; statements here contain no secrets)
  { echo; echo "STOP: D1 query failed: $1"; echo "statement: $(printf '%s' "$2" | tr '\n' ' ' | head -c 200 | redact)"
    if [ -s "$D1_OUT" ]; then echo "--- Wrangler stdout (redacted, last 12 lines):"; tail -n 12 "$D1_OUT" | head -c 1500 | redact; fi
    if [ -s "$RUN_DIR/wrangler.err" ]; then echo "--- Wrangler stderr (redacted, last 12 lines):"; tail -n 12 "$RUN_DIR/wrangler.err" | redact; fi; } | tee -a "$RUN_DIR/failure.redacted.log" >&2
  printf 'STOP D1 query failed: %s\n' "$1" >>"$EVIDENCE"; return 1; }
q(){ local rc=0; : >"$D1_OUT"; WR d1 execute "$DB_NAME" --remote --json --command "$1" >"$D1_OUT" 2>>"$RUN_DIR/wrangler.err" || rc=$?
  [ "$rc" = 0 ] || { q_fail "Wrangler exited with status $rc" "$1"; return 1; }; }
qrows(){ q "$1" || return 1; node "$HERE/d1json.mjs" "$D1_OUT" rows 2>"$D1_ERR" || { q_fail "$(cat "$D1_ERR")" "$1"; return 1; }; }
qfield(){ q "$1" || return 1; node "$HERE/d1json.mjs" "$D1_OUT" field "$2" 2>"$D1_ERR" || { q_fail "$(cat "$D1_ERR")" "$1"; return 1; }; }
qcolumn(){ q "$1" || return 1; node "$HERE/d1json.mjs" "$D1_OUT" column "$2" 2>"$D1_ERR" || { q_fail "$(cat "$D1_ERR")" "$1"; return 1; }; }
live_version(){ local rc=0 f="$RUN_DIR/deployments.out"; : >"$f"; WR deployments list --name "$WORKER" --json >"$f" 2>>"$RUN_DIR/wrangler.err" || rc=$?
  if [ "$rc" != 0 ]; then D1_OUT="$f" q_fail "wrangler deployments list exited with status $rc" "deployments list"; return 1; fi
  node "$HERE/d1json.mjs" "$f" liveversion 2>"$D1_ERR" || { D1_OUT="$f" q_fail "$(cat "$D1_ERR")" "deployments list"; return 1; }; }
# EMAIL-01-R02: after the upload, Cloudflare can take a few seconds to report the new version as live (run 52319975272 compared one second
# after the upload and stopped although the deployment was correct). Poll a BOUNDED number of times, and only while the live version is still the
# recorded baseline. Any third version is genuine drift and stops at once; a version that never arrives fails closed. Never retries a mutation.
await_live_version(){ local want="$1" base n=0 max="${LIVE_POLL_ATTEMPTS:-12}" gap="${LIVE_POLL_SECONDS:-5}" lv
  base=$(cat "$RUN_DIR/BASELINE_VERSION" 2>/dev/null || echo none)
  while :; do
    n=$((n+1)); lv=$(live_version 2>/dev/null) || lv=""
    if [ "$lv" = "$want" ]; then [ "$n" -gt 1 ] && echo "   NOTE the new version became live after $n checks" >>"$EVIDENCE"; return 0; fi
    if [ -n "$lv" ] && [ "$lv" != "$base" ]; then echo "live version is $lv: neither the baseline ($base) nor the version just deployed ($want); another deployment changed it" >&2; return 2; fi
    if [ "$n" -ge "$max" ]; then echo "the deployed version $want did not become live after $n checks (live: ${lv:-unreadable})" >&2; return 1; fi
    sleep "$gap"
  done; }
receipts_match_source(){ # $1 receipts json file, $2 expected count: every receipt hash equals the pinned source bytes
 node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==Number(process.argv[3])||bad.length){console.error("receipts:",r.length,"mismatch:",bad.join(","));process.exit(1)}' "$1" "$SRC_DIR/migrations" "$2"; }
