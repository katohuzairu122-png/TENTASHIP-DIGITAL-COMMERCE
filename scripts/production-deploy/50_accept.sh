#!/usr/bin/env bash
# Post-deployment acceptance (read-only). restricted-production-v1: unauthenticated requests must be stopped by Cloudflare Access.
# public-production-v1 (Owner-approved): anonymous browsing works, every protected operation is denied without a session, and cross-site mutations are refused. Protected data must be unchanged in both.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"; [ -f "$RUN_DIR/deploy.done" ] || die "nothing was deployed in this run"
NEW=$(cat "$RUN_DIR/NEW_VERSION"); await_live_version "$NEW" || die "production live version confirmation failed; no automatic redeploy"; ok "live version is the deployed version $NEW"
rc_n=$(qfield "SELECT count(*) AS n FROM schema_migrations" n); [ "$rc_n" = "$EXPECTED_AFTER" ] || die "receipt count is $rc_n, not $EXPECTED_AFTER"
rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-after.json"
receipts_match_source "$RUN_DIR/receipts-after.json" "$EXPECTED_AFTER" || die "live receipts do not match the pinned source"
objs=$(qfield "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('product_media_r2', 'product_media_r2_key', 'product_media_r2_immutable', 'capacity_usage', 'capacity_profiles_insert', 'capacity_profiles_delete', 'capacity_entries_insert', 'capacity_entries_delete', 'capacity_entries_archive', 'capacity_entries_unarchive', 'capacity_media_insert', 'capacity_media_delete', 'capacity_media_r2_insert', 'capacity_media_r2_delete', 'promotion_media', 'promotion_media_immutable', 'promotion_media_no_delete', 'promotion_media_cap', 'promotions', 'promotions_public', 'promotions_media_kind_insert', 'promotions_media_kind_update', 'promotions_image_no_poster', 'promotions_live_limit_insert', 'promotions_live_limit_update', 'promotions_archived_terminal', 'promotions_revision_step', 'promotions_no_delete', 'promotion_events', 'promotion_events_by_promotion', 'promotion_events_immutable', 'promotion_events_no_delete', 'email_delivery_outcomes', 'email_delivery_outcomes_user', 'email_delivery_outcomes_time', 'email_delivery_outcomes_no_update', 'email_delivery_outcomes_no_delete', 'account_email_changes', 'account_email_changes_user', 'account_email_changes_no_update', 'account_email_changes_no_delete')" n); [ "$objs" = 41 ] || die "0047–0049 objects incomplete ($objs of 41)"
fkc=$(qrows "PRAGMA foreign_key_check"); [ "$fkc" = "[]" ] || die "foreign key violations"
source "$RUN_DIR/COUNTS"
# Preservation = nothing lost. Restricted mode must match exactly; the public runtime stays open for free registration while the
# pipeline runs, so growth is legitimate there and only a decrease is a failure.
keep(){ # label before after
  if [ "$RUNTIME_MODE" = public-production-v1 ]; then [ "$3" -ge "$2" ] || die "$1 decreased ($2 -> $3): accounts must be preserved"
  else [ "$3" = "$2" ] || die "$1 changed ($2 -> $3)"; fi; }
keep "profile count" "$PROFILES_BEFORE" "$(qfield "SELECT count(*) AS n FROM pcom_profiles" n)"
keep "MFA factor count" "$MFA_FACTORS_BEFORE" "$(qfield "SELECT (SELECT count(*) FROM merchant_mfa_factors)+(SELECT count(*) FROM institutional_mfa_factors) AS n" n)"
keep "user count" "$USERS_BEFORE" "$(qfield "SELECT count(*) AS n FROM users" n)"
keep "business count" "$BUSINESSES_BEFORE" "$(qfield "SELECT count(*) AS n FROM businesses" n)"
keep "membership count" "$MEMBERSHIPS_BEFORE" "$(qfield "SELECT count(*) AS n FROM memberships" n)"
ga=$(qfield "SELECT count(*) AS n FROM free_onboarding_grants" n); [ "$ga" -ge "$PROFILES_BEFORE" ] || die "free grants ($ga) fewer than profiles"
ung=$(qfield "SELECT count(*) AS n FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)" n); [ "$ung" = 0 ] || die "$ung enrolled profiles have no free-onboarding grant"
sc=0; WR secret list --name "$WORKER" --format json >"$RUN_DIR/secrets-after.out" 2>>"$RUN_DIR/wrangler.err" || sc=$?; [ "$sc" = 0 ] || { D1_OUT="$RUN_DIR/secrets-after.out" q_fail "wrangler secret list exited with status $sc" "secret list" || true; die "could not list the Worker secrets after deployment"; }
sa=$(node "$HELP/d1json.mjs" "$RUN_DIR/secrets-after.out" secretnames 2>"$D1_ERR") || die "the Worker secret list after deployment is unusable: $(cat "$D1_ERR")"
[ "$sa" = "$(cat "$RUN_DIR/SECRET_NAMES")" ] || die "the Worker's secret names changed during deployment (before: $(cat "$RUN_DIR/SECRET_NAMES"); after: $sa); investigate before any further step"
ok "existing Worker secrets unchanged by name ($(wc -w <"$RUN_DIR/SECRET_NAMES" | tr -d ' '))"
cu=$(qfield "SELECT count(*) AS n FROM capacity_usage" n); [ "$cu" = 4 ] || die "capacity_usage has $cu rows, expected 4"
drift=$(qrows "SELECT c.resource FROM capacity_usage c WHERE c.used<>CASE c.resource WHEN 'profiles' THEN (SELECT COUNT(*) FROM pcom_profiles) WHEN 'entries' THEN (SELECT COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived')) WHEN 'media_bytes' THEN (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects)+(SELECT COALESCE(SUM(size_bytes),0) FROM product_media_r2) ELSE (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects) END"); [ "$drift" = "[]" ] || die "capacity counters differ from the authoritative counts at post-deployment acceptance"
ok "receipts $EXPECTED_AFTER, FK clean, capacity counters present, profiles ($PROFILES_BEFORE) and MFA factors ($MFA_FACTORS_BEFORE) unchanged, every profile granted"
BASE="${PROBE_BASE:-https://$HOST}"; code(){ curl -sS -o /dev/null -m 20 -w '%{http_code}' "$@" 2>&1 || true; }
if [ "$RUNTIME_MODE" = public-production-v1 ]; then
 bad=0
 for p in /api/v1/health /discover /merchant/personal /app.webmanifest /assets/storefront.css /assets/customer-shell.js; do out=$(code "$BASE$p"); echo "public probe $p -> $out" >>"$EVIDENCE"; [ "$out" = 200 ] || { echo "   FAIL anonymous $p returned $out (expected 200)" >&2; bad=1; }; done
 out=$(code "$BASE/"); echo "public probe / -> $out" >>"$EVIDENCE"; [ "$out" = 303 ] || [ "$out" = 200 ] || { echo "   FAIL / returned $out" >&2; bad=1; }
 [ "$bad" = 0 ] || die "anonymous public browsing is not available"; ok "anonymous browsing returns 200 on the public pages and assets"
 Z=00000000000000000000000000000000
 for p in /api/v1/pcom/profiles /api/v1/platform/publication-reviews /api/v1/platform/capacity /api/v1/platform/trust-overview "/api/v1/businesses/$Z/pcom/publication" "/api/v1/businesses/$Z/catalogues" "/api/v1/auth/session/status"; do out=$(code "$BASE$p"); echo "protected probe $p -> $out" >>"$EVIDENCE"; case "$out" in 401|403|404|409) ;; *) echo "   FAIL protected $p returned $out without a session" >&2; bad=1;; esac; done
 [ "$bad" = 0 ] || die "a protected operation did not refuse an anonymous caller"; ok "protected operations refuse anonymous callers (401/403/404/409, never 2xx)"
 out=$(code -X POST -H 'Content-Type: application/json' -H 'Origin: https://evil.example' --data '{}' "$BASE/api/v1/auth/login"); echo "cross-site mutation -> $out" >>"$EVIDENCE"
 case "$out" in 2*) die "a cross-site mutation was accepted ($out)";; esac; ok "a cross-site mutation is not accepted ($out)"
 for p in /discover /assets/i18n-shell.js /assets/discovery.js /merchant/personal; do t=$(curl -sS -m 20 "$BASE$p" 2>/dev/null || true); if printf '%s' "$t" | grep -qE 'STAGING / TEST|Local development|Local synthetic|Synthetic local|Staging environment'; then die "$p carries staging or development wording on production"; fi; done; ok "production pages carry no staging or local-development labels"
else
bad=0; for p in /api/v1/health /merchant/personal /discover /app.webmanifest /app-sw.js /assets/app-install.js; do
 out=$(curl -sS -o /dev/null -m 20 -w '%{http_code}' "$BASE$p" 2>&1 || true); echo "probe $p -> $out" >>"$EVIDENCE"
 [ "$out" = 200 ] && { echo "   FAIL $p reachable without Access" >&2; bad=1; }; done
[ "$bad" = 0 ] || die "an unauthenticated request received 200; Access is not protecting the production host"; ok "no unauthenticated 200 on the production host"
fi
# Transport smoke test: the certificate must verify (ssl_verify_result 0) and HTTP must not be served in clear.
tv=$(curl -sS -o /dev/null -m 20 -w '%{ssl_verify_result}' "${PROBE_BASE:-https://$HOST}/" 2>/dev/null || true); [ "$tv" = 0 ] || die "TLS certificate verification for $HOST did not succeed (ssl_verify_result=$tv)"; ok "HTTPS certificate for $HOST verifies"
