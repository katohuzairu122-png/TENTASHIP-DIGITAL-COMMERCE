# shellcheck shell=bash
# TCDC staging deployment — shared, NON-interactive helpers for the owner-authorized GitHub Actions workflow (and its local fake-Wrangler test).
# Contains no secret. Credentials (CLOUDFLARE_API_TOKEN, TCDC_NAMESPACE, TCDC_ACCESS_AUD) arrive only as environment secrets at run time and are never echoed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PIN_FILE="${RELEASE_PIN_FILE:-$HERE/../staging-exec-final/RELEASE.pin}"
# shellcheck disable=SC1090
source "$PIN_FILE"
case "${SOURCE_COMMIT:-UNSET}" in UNSET*|"") echo "STOP: RELEASE.pin is not filled in; nothing may be deployed" >&2; exit 1;; esac
[[ "$SOURCE_COMMIT" =~ ^[0-9a-f]{40}$ && "$BUNDLE_SHA256" =~ ^[0-9a-f]{64}$ && "$ASSET_COUNT" =~ ^[0-9]+$ && "$MIGRATION_0042_SHA256" =~ ^[0-9a-f]{64}$ && "$MIGRATION_0043_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "STOP: RELEASE.pin has malformed values" >&2; exit 1; }
export SOURCE_COMMIT BUNDLE_SHA256 ASSET_COUNT MIGRATION_0042_SHA256 MIGRATION_0043_SHA256
: "${RUN_DIR:?RUN_DIR (private work and evidence folder) is required}"; : "${SRC_DIR:?SRC_DIR (checkout of the pinned source commit) is required}"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-b0ca727d821092e2e14720223ac07edb}"
export DB_NAME=tentaship-commerce-db-staging WORKER=tentaship-commerce-staging HOST=commerce-staging.tentaship.com WRANGLER_SEND_METRICS=false CI=1
EXPECTED_BEFORE=41; EXPECTED_AFTER=43; LAST_BEFORE=0041_publication_enforcement.sql; LAST_AFTER=0043_free_onboarding.sql
MIGRATIONS=(0042_location_management.sql 0043_free_onboarding.sql); PIN_OF(){ case "$1" in 0042_*) echo "$MIGRATION_0042_SHA256";; 0043_*) echo "$MIGRATION_0043_SHA256";; esac; }
mkdir -p "$RUN_DIR"; touch "$RUN_DIR/wrangler.err"; EVIDENCE="$RUN_DIR/EVIDENCE.txt"; touch "$EVIDENCE"
WR(){ ${WRANGLER_CMD:-npx --yes wrangler@4.176.0} "$@"; }
say(){ printf '\n== %s\n' "$*"; }
ok(){ printf '   OK   %s\n' "$*"; printf 'OK   %s\n' "$*" >>"$EVIDENCE"; }
die(){ local tail=""; printf '\nSTOP: %s\n' "$*" >&2; printf 'STOP %s\n' "$*" >>"$EVIDENCE"
  # A bare "not the expected value" message hides the real cause when Wrangler itself failed: show its last (redacted) messages too.
  if [ -s "$RUN_DIR/wrangler.err" ]; then tail="$(tail -n 8 "$RUN_DIR/wrangler.err" | redact)"; echo "--- last Wrangler messages (redacted):" >&2; echo "$tail" >&2; { echo "--- last Wrangler messages (redacted):"; echo "$tail"; } >>"$RUN_DIR/failure.redacted.log"; fi; exit 1; }
lit(){ printf '%s' "$1" | sed 's/[][\.*^$/|]/\\&/g'; }
# Exact-value redaction first (Actions masks only the live log, not uploaded files), then any 32/64-hex identifier.
redact(){ local a n; a="$(lit "${TCDC_ACCESS_AUD:-@@none@@}")"; n="$(lit "${TCDC_NAMESPACE:-@@none@@}")"; sed -E "s/$a/<redacted-aud>/g; s/$n/<redacted-ns>/g" | sed -E 's/\b[a-f0-9]{64}\b/<redacted64>/g; s/\b[a-f0-9]{32}\b/<redacted32>/g'; }
# Actionable, redacted diagnostics for any unexpected command failure (set -e): names the script, line and command and shows the last Wrangler messages.
# Exact secret values and 32/64-hex identifiers are redacted first. Also written to failure.redacted.log, which the workflow uploads as evidence.
on_err(){ local rc=$? line="${BASH_LINENO[0]}" cmd="$BASH_COMMAND" msg tail; trap - ERR
  msg="STOP: step failed (exit $rc) at $(basename "${BASH_SOURCE[1]:-$0}"):$line while running: $(printf '%s' "$cmd" | redact | head -c 300)"
  tail=""; if [ -s "$RUN_DIR/wrangler.err" ]; then tail="$(tail -n 20 "$RUN_DIR/wrangler.err" | redact)"; fi
  { echo; echo "$msg"; [ -z "$tail" ] || { echo "--- last Wrangler messages (redacted):"; echo "$tail"; }; } | tee -a "$RUN_DIR/failure.redacted.log" >&2
  printf 'STOP %s\n' "$msg" >>"$EVIDENCE"; echo "::error title=Staging step failed::$msg" >&2; exit "$rc"; }
set -E; trap on_err ERR
sql(){ WR d1 execute "$DB_NAME" --remote --json --command "$1" 2>>"$RUN_DIR/wrangler.err"; }
jfield(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const i=s.search(/^\[\s*$/m);if(i<0)throw Error("no JSON result");const j=JSON.parse(s.slice(i));console.log(j[0].results[0][process.argv[1]])}catch(e){console.error("Wrangler returned no usable JSON result ("+e.message+")");process.exit(1)}})' "$1"; }
jrows(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const i=s.search(/^\[\s*$/m);if(i<0)throw Error("no JSON result");const j=JSON.parse(s.slice(i));console.log(JSON.stringify(j[0].results))}catch(e){console.error("Wrangler returned no usable JSON result ("+e.message+")");process.exit(1)}})'; }
live_version(){ WR deployments list --name "$WORKER" --json 2>>"$RUN_DIR/wrangler.err" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s.slice(s.search(/[\[{]/)));const l=Array.isArray(d)?d:(d.deployments||[]);const x=l[l.length-1]||l[0];const v=x&&(x.versions||[]).sort((a,b)=>b.percentage-a.percentage)[0];console.log(v?v.version_id:"")})'; }
receipts_match_source(){ # $1 receipts json file, $2 expected count: every receipt hash equals the pinned source bytes
 node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==Number(process.argv[3])||bad.length){console.error("receipts:",r.length,"mismatch:",bad.join(","));process.exit(1)}' "$1" "$SRC_DIR/migrations" "$2"; }
