# shellcheck shell=bash
# Shared settings for TCDC-UAT-01/02-RFINAL staging release (Worker + 26 assets; NO database migration) (restricted staging only). Sourced by the numbered scripts; never run directly.
# Nothing here reads or prints a secret. The only operator-supplied non-secret values (namespace, Access AUD) are
# prompted in 03_deploy.sh, kept in a private run folder outside Git, and the generated config is deleted afterwards.
set -euo pipefail
export SOURCE_COMMIT=8843c6ce7b99b8444e412c2cd76f1240554c901b
export BUNDLE_SHA256=e08f1736915f597c99f4d82c28cb22974f93c64bf59713b90cbbe4e493bdad70   # clean in-tree build of SOURCE_COMMIT (merge of PR #79): esbuild@0.25.2 + qrcode-generator@1.4.4
# BASELINE_VERSION is read from the live deployment by 00_preflight.sh and stored in the run folder (nothing is assumed).
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb      # INFINICUS LLC
export DB_NAME=tentaship-commerce-db-staging
export WORKER=tentaship-commerce-staging
export HOST=commerce-staging.tentaship.com
export WRANGLER_SEND_METRICS=false
export CI=1
ROOT="${TCDC_EXEC_ROOT:-/d/TCDC-staging-exec-rfinal}"                      # private backup/run area on D: (Git Bash path style)
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED_RECEIPTS=41; EXPECTED_LAST=0041_publication_enforcement.sql
EXPECTED_BASELINE_PREFIX=e0733e88   # Worker version deployed by the UAT-01/02 staging run (read from live by preflight; must match)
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
