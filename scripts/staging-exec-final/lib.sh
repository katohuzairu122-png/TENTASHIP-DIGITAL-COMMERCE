# shellcheck shell=bash
# Shared settings for the TCDC-FINAL staging release (migrations 0044, 0045 and 0046 + Worker + 33 assets) (restricted staging only). Sourced by the numbered scripts.
# Nothing here reads or prints a secret. The only operator-supplied non-secret values (namespace, Access AUD) are
# prompted in 03_deploy.sh, kept in a private run folder outside Git, and the generated config is deleted afterwards.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$HERE/RELEASE.pin"
case "${SOURCE_COMMIT:-UNSET}" in UNSET*|"") echo "STOP: RELEASE.pin is not filled in. The Owner-reviewed release package must be pinned first." >&2; exit 1;; esac
[[ "$SOURCE_COMMIT" =~ ^[0-9a-f]{40}$ && "$BUNDLE_SHA256" =~ ^[0-9a-f]{64}$ && "$ASSET_COUNT" =~ ^[0-9]+$ ]] || { echo "STOP: RELEASE.pin has malformed values" >&2; exit 1; }
export SOURCE_COMMIT BUNDLE_SHA256 ASSET_COUNT MIGRATION_0044_SHA256 MIGRATION_0045_SHA256 MIGRATION_0046_SHA256 MIGRATION_0047_SHA256
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb      # INFINICUS LLC
export DB_NAME=tentaship-commerce-db-staging
export WORKER=tentaship-commerce-staging
export HOST=commerce-staging.tentaship.com
export WRANGLER_SEND_METRICS=false
export CI=1
ROOT="${TCDC_EXEC_ROOT:-/d/TCDC-staging-exec-final}"                      # private backup/run area on D: (Git Bash path style)
EXPECTED_RECEIPTS_BEFORE=43; EXPECTED_LAST_BEFORE=0043_free_onboarding.sql; EXPECTED_RECEIPTS_AFTER=47; EXPECTED_LAST_AFTER=0047_capacity.sql   # fallback scripts support 43 -> 47 only; a ledger already at 46 uses the protected workflow (applies 0047 alone)
EXPECTED_BASELINE_PREFIX=82cf3c08   # Worker version deployed by the RFINAL staging run (read from live by preflight; must match)
MIGRATIONS=(0044_session_policy.sql 0045_media_cleanup.sql 0046_trust_support.sql 0047_capacity.sql); PIN_OF(){ case "$1" in 0044_*) echo "$MIGRATION_0044_SHA256";; 0045_*) echo "$MIGRATION_0045_SHA256";; 0046_*) echo "$MIGRATION_0046_SHA256";; 0047_*) echo "$MIGRATION_0047_SHA256";; esac; }
WR(){ npx --yes wrangler@4.176.0 "$@"; }
say(){ printf '\n== %s\n' "$*"; }
ok(){ printf '   OK   %s\n' "$*"; }
die(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
confirm(){ local a; read -r -p "$1
Type $2 to continue (anything else aborts): " a; [ "$a" = "$2" ] || die "not confirmed; nothing further was changed"; }
need_run(){ [ -f "$ROOT/CURRENT" ] || die "run 00_preflight.sh first"; RUN="$(cat "$ROOT/CURRENT")"; [ -d "$RUN" ] || die "run folder missing: $RUN"; BASELINE_VERSION="$(cat "$RUN/BASELINE_VERSION.txt" 2>/dev/null)"; [ -n "$BASELINE_VERSION" ] || die "baseline version not recorded (run 00_preflight.sh)"; }
redact(){ sed -E 's/\b[a-f0-9]{64}\b/<redacted64>/g; s/\b[a-f0-9]{32}\b/<redacted32>/g'; }
# Run SQL remotely and print JSON; wrangler diagnostics go to the run log, never to stdout.
sql(){ WR d1 execute "$DB_NAME" --remote --json --command "$1" 2>>"$RUN/wrangler.err"; }
# jsfield <json-on-stdin> <field> : first row, named column
jfield(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const j=JSON.parse(s.slice(i));console.log(j[0].results[0][process.argv[1]])})' "$1"; }
jrows(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const j=JSON.parse(s.slice(i));console.log(JSON.stringify(j[0].results))})'; }
live_version(){ WR deployments list --name "$WORKER" --json 2>>"$RUN/wrangler.err" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s.slice(s.search(/[\[{]/)));const a=(Array.isArray(d)?d:d.deployments||[]).slice().sort((x,y)=>String(y.created_on).localeCompare(String(x.created_on)))[0];const v=(a.versions||[]).find(x=>x.percentage===100)||{};console.log(v.version_id||"")})'; }
