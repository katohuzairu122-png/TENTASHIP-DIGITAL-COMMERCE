#!/usr/bin/env bash
# OWNER-RUN administrator access tool for restricted staging. Creates/recovers NAMED institutional administrator accounts using the
# existing trusted library code. No default password is ever created; the account holder chooses the password on the activation page.
# Usage (from the repository root, after `git fetch origin main` and checking out the reviewed commit):
#   bash scripts/staging-exec-admin/admin.sh list
#   bash scripts/staging-exec-admin/admin.sh issue <email> "<label>" operator|auditor|incident_responder|privacy_reviewer|audit_reviewer
#   bash scripts/staging-exec-admin/admin.sh reissue <account-id>            (replace a pending activation token)
#   bash scripts/staging-exec-admin/admin.sh authorize <account-id>          (after the password was set on the activation page)
#   bash scripts/staging-exec-admin/admin.sh recover <account-id>            (forgotten password; authenticator is kept and still required)
#   bash scripts/staging-exec-admin/admin.sh recover-device <account-id>     (lost authenticator; password AND authenticator are reset)
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
ACTION="${1:-}"; [ -n "$ACTION" ] || die "usage: admin.sh list|issue|reissue|authorize|recover|recover-device (see header)"; shift || true
for t in git node npx; do command -v "$t" >/dev/null || die "missing tool: $t"; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "Node 20+ required"
[ -z "$(git status --porcelain -- cloudflare scripts/staging-exec-admin migrations)" ] || die "uncommitted changes in reviewed directories; use a clean checkout of the reviewed commit"
umask 077
say "Private working area ($ROOT)"; mkdir -p "$ROOT"; RUN=$(mktemp -d "$ROOT/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX"); chmod 700 "$RUN" 2>/dev/null || true; : >"$RUN/wrangler.err"
# Remove the local one-time secret even if confirmation, apply or verification fails.
trap 'rm -f "$RUN/plan.json" "$RUN/apply.sql"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
case "$(cd "$ROOT" && pwd -W 2>/dev/null || pwd)" in *TENTASHIP-DIGITAL-COMMERCE*) die "working area must be outside the repository";; esac
ok "source $(git rev-parse --short HEAD)"
say "Cloudflare identity and database (read-only)"
WR whoami >"$RUN/whoami.txt" 2>>"$RUN/wrangler.err" || true; grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN/whoami.txt" || die "login does not include account INFINICUS LLC. Run: npx wrangler login"
[ "$(sql "SELECT count(*) AS n FROM system_metadata WHERE key='product' AND value='TCDC'" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);console.log(JSON.parse(s.slice(i))[0].results[0].n)})')" = 1 ] || die "target is not a TCDC database"
ok "authenticated; $DB_NAME reachable"
inventory(){ sql "SELECT a.id,a.email,a.label,a.role,a.state,a.revision,f.state AS factor,(SELECT count(*) FROM institutional_sessions s WHERE s.account_id=a.id AND s.expires_at>unixepoch()) AS live_sessions,(SELECT value FROM system_metadata WHERE key='institutional_authority_mode') AS authority FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id ORDER BY a.created_at" | jrows | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);if(!r.length){console.log("   (no institutional administrator accounts)");return}for(const x of r)console.log("   "+x.id+"  "+x.email+"  "+x.role+"  state="+x.state+" rev="+x.revision+" factor="+(x.factor||"none")+" live_sessions="+x.live_sessions+" authority="+(x.authority||"legacy-compatible"))})'; }
say "Current administrator accounts"; inventory
[ "$ACTION" = list ] && { say "No change made"; exit 0; }
case "$ACTION" in
  issue) [ $# -eq 3 ] || die "usage: issue <email> \"<label>\" <role>"; PLAN=(issue "$1" "$2" "$3");;
  authorize) [ $# -eq 1 ] || die "usage: authorize <account-id>"; PLAN=(authorize "$1");;
  reissue|recover|recover-device) [ $# -eq 1 ] || die "usage: $ACTION <account-id>"
    [[ "$1" =~ ^[a-f0-9]{32}$ ]] || die "invalid account id"
    STATE=pending_mfa; [ "$ACTION" != reissue ] || STATE=pending_enrollment
    REV=$(sql "SELECT revision FROM institutional_accounts WHERE id='$1' AND state='$STATE'" | jrows | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.length===1?r[0].revision:"")})')
    [[ "$REV" =~ ^[1-9][0-9]*$ ]] || die "account not found or not in $STATE state"
    PLAN=("$ACTION" "$1" "$REV");;
  *) die "unknown action";;
esac
say "Plan (nothing remote has changed yet)"
EXPECT=$(node "$HERE/plan.mjs" plan "$RUN" "${PLAN[@]}") || die "planner rejected the request"
ok "statement batch prepared: $RUN/apply.sql (hashes only, no secret)"; echo "   expected result: $EXPECT"
confirm "Apply this ${PLAN[0]} change to $DB_NAME ($HOST) now? It is one atomic import and is recorded in the identity event log." APPLY
say "Apply"
WR d1 execute "$DB_NAME" --remote --file "$RUN/apply.sql" -y >"$RUN/apply.log" 2>&1 || { rm -f "$RUN/plan.json"; die "apply FAILED (see $RUN/apply.log). No secret was shown. Run: admin.sh list"; }
say "Verify the resulting state (read-only) before revealing anything"
ID=$(node -p 'JSON.parse(process.argv[1]).id' "$EXPECT"); WANT_STATE=$(node -p 'JSON.parse(process.argv[1]).state' "$EXPECT"); WANT_REV=$(node -p 'String(JSON.parse(process.argv[1]).revision||"")' "$EXPECT"); WANT_FACTOR=$(node -p 'String(JSON.parse(process.argv[1]).factor_state||"")' "$EXPECT")
GOT=$(sql "SELECT a.state,a.revision,f.state AS factor FROM institutional_accounts a LEFT JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.id='$ID'" | jrows)
node -e 'const g=JSON.parse(process.argv[1])[0],s=process.argv[2],r=process.argv[3],f=process.argv[4];if(!g||g.state!==s||(r&&String(g.revision)!==r)||(f==="authorized"&&g.factor!=="authorized")||(f===""&&false)){console.error("mismatch: "+JSON.stringify(g));process.exit(1)}' "$GOT" "$WANT_STATE" "$WANT_REV" "$WANT_FACTOR" || { rm -f "$RUN/plan.json"; die "state after apply is not what was expected; no secret was shown. Run: admin.sh list"; }
if [ "$ACTION" = reissue ]; then
  # State/revision alone cannot distinguish concurrent reissues. Verify the exact
  # freshly generated token hash, expiry and audit event without printing either token.
  CHECK=$(node "$HERE/plan.mjs" verify-reissue-query "$RUN") || die "reissue verification query failed"
  MATCH=$(sql "$CHECK" | jrows | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.length===1&&r[0].matched===1?"yes":"no")})')
  [ "$MATCH" = yes ] || die "reissue not verified; no secret was shown. Run: admin.sh list"
fi
ok "state verified"; [ "${PLAN[0]}" = issue ] && echo "   Account id: $ID  (keep it: it is needed for authorize / recover)"
node "$HERE/plan.mjs" reveal "$RUN"
say "Done. Current accounts"; inventory
echo "Administrator page: https://$HOST/platform   (behind Cloudflare Access)"
