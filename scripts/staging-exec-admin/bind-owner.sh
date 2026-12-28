#!/usr/bin/env bash
# Explicit, one-time founding owner binding, staging only. No credentials are created.
# Run from a reviewed, clean checkout with the authenticated Cloudflare custody account.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ "$#" -eq 1 ] || die "usage: bind-owner.sh <existing-account-id>"
ID=$1
[[ "$ID" =~ ^[a-f0-9]{32}$ ]] || die "invalid account id"
for t in git node npx; do command -v "$t" >/dev/null || die "missing tool: $t"; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "Node 20+ required"
[ -z "$(git status --porcelain -- cloudflare scripts/staging-exec-admin migrations)" ] || die "use a clean checkout of the reviewed commit"
umask 077
mkdir -p "$ROOT"; RUN=$(mktemp -d "$ROOT/owner-bind-XXXXXX"); : >"$RUN/wrangler.err"
case "$(cd "$ROOT" && pwd -W 2>/dev/null || pwd)" in *TENTASHIP-DIGITAL-COMMERCE*) die "working area must be outside the repository";; esac
trap 'rm -f "$RUN/apply.sql"' EXIT
WR whoami >"$RUN/whoami.txt" 2>>"$RUN/wrangler.err" || true
grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN/whoami.txt" || die "Cloudflare account mismatch; run npx wrangler login"
GUARD="EXISTS (SELECT 1 FROM system_metadata WHERE key='product' AND value='TCDC') AND NOT EXISTS (SELECT 1 FROM system_metadata WHERE key='restore_quarantine') AND EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode' AND value='named_mfa_v1')"
row="$(sql "SELECT a.id,a.email,a.label,(SELECT value FROM system_metadata WHERE key='institutional_owner_account_id') AS current_owner FROM institutional_accounts a JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.id='$ID' AND a.role='operator' AND a.state='pending_mfa' AND f.state='confirmed' AND $GUARD" | jrows)"
node -e 'const r=JSON.parse(process.argv[1]);if(r.length!==1)process.exit(1);console.log("Confirmed named operator: "+r[0].email+" ("+r[0].label+")")' "$row" || die "account is not an enrolled, MFA-confirmed named operator"
existing="$(node -e 'console.log(JSON.parse(process.argv[1])[0].current_owner??"")' "$row")"
if [ "$existing" = "$ID" ]; then ok "Founding owner already bound; no change made"; exit 0; fi
[ -z "$existing" ] || die "a founding owner is already bound; this tool cannot transfer ownership"
say "Bind founding owner in $DB_NAME ($HOST)"
confirm "Bind the displayed account as the sole access-provisioning authority? No other operator will receive this permission. This binding cannot be transferred through the console." BIND
cat >"$RUN/apply.sql" <<SQL
INSERT INTO system_metadata(key,value)
SELECT 'institutional_owner_account_id','$ID'
WHERE $GUARD AND EXISTS(SELECT 1 FROM institutional_accounts a JOIN institutional_mfa_factors f ON f.account_id=a.id WHERE a.id='$ID' AND a.role='operator' AND a.state='pending_mfa' AND f.state='confirmed')
ON CONFLICT(key) DO NOTHING;
INSERT INTO platform_events(actor,action,target,reason,created_at)
SELECT 'local_os','owner.bind','$ID','Founding owner bound by Cloudflare custody holder',unixepoch() WHERE changes()=1;
SQL
WR d1 execute "$DB_NAME" --remote --file "$RUN/apply.sql" -y >"$RUN/apply.log" 2>&1 || die "binding failed; no credentials issued"
result="$(sql "SELECT EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_owner_account_id' AND value='$ID') AND EXISTS(SELECT 1 FROM platform_events WHERE action='owner.bind' AND target='$ID') AND ($GUARD) AS verified" | jrows)"
node -e 'const r=JSON.parse(process.argv[1]);if(r.length!==1||r[0].verified!==1)process.exit(1)' "$result" || die "binding not verified"
ok "Founding owner binding verified; no new account or password created"
echo "Use the Control Console after the reviewed owner management Worker has been deployed to staging."
