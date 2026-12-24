#!/usr/bin/env bash
# OWNER-RUN, restricted staging only. Resets the password of ONE pinned synthetic merchant account, revokes its sessions and records an
# immutable security event. MFA factor, recovery codes, memberships, businesses and all other accounts are not touched.
# Run from a CLEAN checkout of the reviewed commit, in Git Bash:   bash scripts/staging-exec-security/reset-merchant-password.sh
# The new password is generated locally and shown once on your screen only; it is never written to Git, chat or logs.
set -euo pipefail
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb DB_NAME=tentaship-commerce-db-staging WRANGLER_SEND_METRICS=false CI=1
# The target is supplied by the Owner at run time (never committed): ACCOUNT_EMAIL=<email> ACCOUNT_ID=<32-hex id> bash scripts/...
ACCOUNT_EMAIL="${ACCOUNT_EMAIL:-}"; ACCOUNT_ID="${ACCOUNT_ID:-}"
[[ "$ACCOUNT_EMAIL" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$ ]] || { echo "STOP: set ACCOUNT_EMAIL (see docs/TCDC-STAGING-SECURITY-01.md)" >&2; exit 1; }
[[ "$ACCOUNT_ID" =~ ^[a-f0-9]{32}$ ]] || { echo "STOP: set ACCOUNT_ID to the 32-hex immutable id" >&2; exit 1; }
[[ "$ACCOUNT_EMAIL" == *@example.invalid ]] || { echo "STOP: this tool only accepts synthetic @example.invalid accounts" >&2; exit 1; }
ROOT="${TCDC_ADMIN_ROOT:-/d/TCDC-staging-admin}"; HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WR(){ npx --yes wrangler@4.176.0 "$@"; }
say(){ printf '\n== %s\n' "$*"; }; ok(){ printf '   OK   %s\n' "$*"; }; die(){ printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
j(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=s.search(/^\[\s*$/m);const r=JSON.parse(s.slice(i))[0].results;process.stdout.write(JSON.stringify(r))})'; }
sql(){ WR d1 execute "$DB_NAME" --remote --json --command "$1" 2>>"$RUN/wrangler.err" | j; }
field(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);process.stdout.write(String(r[0]?r[0][process.argv[1]]:""))})' "$1"; }
sha8(){ printf %s "$1" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-8; }
for t in git node npx; do command -v "$t" >/dev/null || die "missing tool: $t"; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "Node 20+ required"
[ -z "$(git status --porcelain -- cloudflare scripts/staging-exec-security migrations)" ] || die "uncommitted changes in reviewed directories; use a clean checkout"
mkdir -p "$ROOT"; RUN="$ROOT/pwreset-$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$RUN"; chmod 700 "$RUN" 2>/dev/null || true; : >"$RUN/wrangler.err"
case "$(cd "$ROOT" && pwd -W 2>/dev/null || pwd)" in *TENTASHIP-DIGITAL-COMMERCE*) die "working area must be outside the repository";; esac
ok "source $(git rev-parse --short HEAD); private working area $RUN"
say "Cloudflare identity and database (read-only)"
WR whoami >"$RUN/whoami.txt" 2>>"$RUN/wrangler.err" || true; grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN/whoami.txt" || die "login does not include account INFINICUS LLC (run: npx wrangler@4.176.0 login)"
[ "$(sql "SELECT count(*) AS n FROM system_metadata WHERE key='product' AND value='TCDC'" | field n)" = 1 ] || die "database is not the Tentaship Commerce database"
ok "$DB_NAME is a Tentaship Commerce database"
say "Verify the exact account (read-only)"
PRE="SELECT u.id AS id,u.email AS email,u.password_hash AS h,(SELECT count(*) FROM sessions s WHERE s.user_id=u.id) AS sessions,(SELECT count(*) FROM merchant_mfa_factors f WHERE f.user_id=u.id) AS factors,(SELECT count(*) FROM merchant_mfa_recovery_codes c WHERE c.user_id=u.id) AS codes,(SELECT count(*) FROM memberships m WHERE m.user_id=u.id) AS memberships,(SELECT count(*) FROM account_security_events a WHERE a.user_id=u.id) AS events,(SELECT count(*) FROM users) AS users,(SELECT group_concat(substr(x.password_hash,1,16)) FROM users x WHERE x.id<>u.id) AS others FROM users u WHERE u.email='$ACCOUNT_EMAIL'"
ROW="$(sql "$PRE")"; [ "$(printf %s "$ROW" | field id)" = "$ACCOUNT_ID" ] || die "account id does not match the pinned immutable id; nothing was changed"
[ "$(printf %s "$ROW" | field email)" = "$ACCOUNT_EMAIL" ] || die "email mismatch; nothing was changed"
OLD_HASH="$(printf %s "$ROW" | field h)"; [[ "$OLD_HASH" =~ ^[a-f0-9]{32}:[a-f0-9]{64}$ ]] || die "unexpected stored hash format"
B_FACTORS="$(printf %s "$ROW" | field factors)"; B_CODES="$(printf %s "$ROW" | field codes)"; B_MEMB="$(printf %s "$ROW" | field memberships)"; B_EVENTS="$(printf %s "$ROW" | field events)"; B_USERS="$(printf %s "$ROW" | field users)"; B_OTHERS="$(printf %s "$ROW" | field others)"
ok "id ${ACCOUNT_ID:0:6}… matches; sessions=$(printf %s "$ROW" | field sessions) mfa_factors=$B_FACTORS recovery_codes=$B_CODES memberships=$B_MEMB users=$B_USERS"
read -r -p "Type ROTATE $ACCOUNT_EMAIL to reset ONLY this account (anything else aborts): " A; [ "$A" = "ROTATE $ACCOUNT_EMAIL" ] || die "not confirmed; nothing was changed"
read -r -s -p "OPTIONAL: type the EXPOSED old password so the script can prove it is invalidated (hidden, never stored; Enter to skip): " OLD_PW; echo
say "Recovery point (read-only) and local plan"
WR d1 time-travel info "$DB_NAME" >"$RUN/time-travel-before.txt" 2>>"$RUN/wrangler.err" || true; ok "time-travel bookmark recorded"
node "$HERE/plan.mjs" plan "$RUN" "$ACCOUNT_ID" "$ACCOUNT_EMAIL" "$OLD_HASH"
say "Apply (one atomic import)"
WR d1 execute "$DB_NAME" --remote --file "$RUN/apply.sql" >"$RUN/apply.log" 2>>"$RUN/wrangler.err" || die "apply failed; see $RUN/apply.log (state unchanged unless the import completed)"
ok "applied"
say "Verify (read-only)"
POST="$(sql "$PRE")"; NEW_HASH="$(printf %s "$POST" | field h)"; FAIL=0
chk(){ if [ "$2" = "$3" ]; then ok "$1"; else printf '   FAIL %s (expected %s, got %s)\n' "$1" "$3" "$2"; FAIL=1; fi; }
chk "password hash replaced" "$([ "$NEW_HASH" != "$OLD_HASH" ] && echo yes || echo no)" yes
chk "all sessions revoked" "$(printf %s "$POST" | field sessions)" 0
chk "MFA factor preserved" "$(printf %s "$POST" | field factors)" "$B_FACTORS"
chk "recovery codes preserved" "$(printf %s "$POST" | field codes)" "$B_CODES"
chk "memberships preserved" "$(printf %s "$POST" | field memberships)" "$B_MEMB"
chk "security event appended" "$(printf %s "$POST" | field events)" "$((B_EVENTS+1))"
chk "account count unchanged" "$(printf %s "$POST" | field users)" "$B_USERS"
chk "other accounts' hashes untouched" "$(printf %s "$POST" | field others)" "$B_OTHERS"
chk "no pending MFA proofs/enrolment" "$(sql "SELECT (SELECT count(*) FROM merchant_mfa_login_proofs WHERE user_id='$ACCOUNT_ID')+(SELECT count(*) FROM merchant_mfa_enrol_sessions WHERE user_id='$ACCOUNT_ID') AS n" | field n)" 0
CHECK="$(NEW_PW="$(cat "$RUN/new.pw")" OLD_PW="$OLD_PW" node "$HERE/plan.mjs" check "$NEW_HASH")"; unset OLD_PW
chk "new password verifies against stored hash" "$(printf %s "$CHECK" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).new_matches')" true
if [ "$(printf %s "$CHECK" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).old_matches')" = null ]; then echo "   SKIP old-password check (not supplied)"; else chk "exposed old password no longer verifies" "$(printf %s "$CHECK" | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).old_matches')" false; fi
{ echo "TCDC-STAGING-SECURITY-01 evidence (redacted) $(date -u +%FT%TZ) source $(git rev-parse --short HEAD)"; echo "account ${ACCOUNT_ID:0:6}… email $ACCOUNT_EMAIL"; echo "hash sha256 before $(sha8 "$OLD_HASH") after $(sha8 "$NEW_HASH")"; echo "result $([ $FAIL = 0 ] && echo PASS || echo FAIL)"; } | tee "$RUN/EVIDENCE.txt"
[ $FAIL = 0 ] || { rm -f "$RUN/new.pw"; die "verification FAILED; the new password was NOT shown. Send me $RUN/EVIDENCE.txt (no secrets)."; }
node "$HERE/plan.mjs" reveal "$RUN"
echo "Next: sign in once with the new password and your authenticator, then change it in Account settings -> Password to one only you know."
