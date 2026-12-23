# shellcheck shell=bash
# Shared settings for TCDC-STAGING-FINAL-01C/D (restricted staging only). Sourced by the numbered scripts; never run directly.
# Nothing here reads or prints a secret. The only operator-supplied non-secret values (namespace, Access AUD) are
# prompted in 03_deploy.sh, kept in a private run folder outside Git, and the generated config is deleted afterwards.
set -euo pipefail
export SOURCE_COMMIT=a623e4fd095c9bf9e7b63a78d1f44408a9df24f6
export BUNDLE_SHA256=da01723e26d88d6937c62e37c322a143b355096592ecc32c0c4ab50c07570dfa   # clean in-tree build: esbuild@0.25.2 + qrcode-generator@1.4.4 (path comments make out-of-tree builds differ)
export BASELINE_VERSION=fb88fb58-1bb5-4095-aef2-b4dd53e7a351
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb      # INFINICUS LLC
export DB_NAME=tentaship-commerce-db-staging
export WORKER=tentaship-commerce-staging
export HOST=commerce-staging.tentaship.com
export WRANGLER_SEND_METRICS=false
export CI=1
ROOT="${TCDC_EXEC_ROOT:-/d/TCDC-staging-exec}"                      # private backup/run area on D: (Git Bash path style)
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS="0034_booking_attendance_outcomes.sql 0035_account_recovery.sql 0036_merchant_mfa.sql 0037_mfa_enforcement.sql 0038_request_messages.sql 0039_contact_location.sql"
declare -A PIN=(
 [0034_booking_attendance_outcomes.sql]=7e698d49fb68659a920fff9f12154375797c2e37719ad8e526a18adbc0d39ffc
 [0035_account_recovery.sql]=57c50340c049a2eca7867eba908086f2d566609ba0e0b0b08266105ba38a3ba0
 [0036_merchant_mfa.sql]=ce7792aad8826904ae27f7d533f9a3e57ba236ee91dad9c06b4c09f0650aaf9a
 [0037_mfa_enforcement.sql]=c12d5637062a22445394dfedbea81cc54f5ba59fa145271256f2ace7e53429a7
 [0038_request_messages.sql]=42ba4cb8cc61b7ef990c704e124bd36383de7cf65960b6611234f66f18a56852
 [0039_contact_location.sql]=f1ee75119603077294a8bc3651e1a99bf6352f3b822d30943e8759988a6fbdeb )
WR(){ npx --yes wrangler@4.176.0 "$@"; }
say(){ printf '\n== %s\n' "$*"; }
ok(){ printf '   OK   %s\n' "$*"; }
die(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
confirm(){ local a; read -r -p "$1
Type $2 to continue (anything else aborts): " a; [ "$a" = "$2" ] || die "not confirmed; nothing further was changed"; }
need_run(){ [ -f "$ROOT/CURRENT" ] || die "run 00_preflight.sh first"; RUN="$(cat "$ROOT/CURRENT")"; [ -d "$RUN" ] || die "run folder missing: $RUN"; }
redact(){ sed -E 's/\b[a-f0-9]{64}\b/<redacted64>/g; s/\b[a-f0-9]{32}\b/<redacted32>/g'; }
# Run SQL remotely and print JSON; wrangler diagnostics go to the run log, never to stdout.
sql(){ WR d1 execute "$DB_NAME" --remote --json --command "$1" 2>>"$RUN/wrangler.err"; }
# jsfield <json-on-stdin> <field> : first row, named column
jfield(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const j=JSON.parse(s.slice(i));console.log(j[0].results[0][process.argv[1]])})' "$1"; }
jrows(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const j=JSON.parse(s.slice(i));console.log(JSON.stringify(j[0].results))})'; }
live_version(){ WR deployments list --name "$WORKER" --json 2>>"$RUN/wrangler.err" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s.slice(s.search(/[\[{]/)));const a=(Array.isArray(d)?d:d.deployments||[]).slice().sort((x,y)=>String(y.created_on).localeCompare(String(x.created_on)))[0];const v=(a.versions||[]).find(x=>x.percentage===100)||{};console.log(v.version_id||"")})'; }
