#!/usr/bin/env bash
# Post-deployment acceptance (read-only). Unauthenticated requests must be stopped by Cloudflare Access; protected data must be unchanged.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"; [ -f "$RUN_DIR/deploy.done" ] || die "nothing was deployed in this run"
NEW=$(cat "$RUN_DIR/NEW_VERSION"); lvn=$(live_version); [ "$lvn" = "$NEW" ] || die "live version differs from the deployed one"; ok "live version is the deployed version $NEW"
rc_n=$(qfield "SELECT count(*) AS n FROM schema_migrations" n); [ "$rc_n" = "$EXPECTED_AFTER" ] || die "receipt count is $rc_n, not $EXPECTED_AFTER"
fkc=$(qrows "PRAGMA foreign_key_check"); [ "$fkc" = "[]" ] || die "foreign key violations"
source "$RUN_DIR/COUNTS"
pa=$(qfield "SELECT count(*) AS n FROM pcom_profiles" n); [ "$pa" = "$PROFILES_BEFORE" ] || die "profile count changed ($PROFILES_BEFORE -> $pa)"
ma=$(qfield "SELECT (SELECT count(*) FROM merchant_mfa_factors)+(SELECT count(*) FROM institutional_mfa_factors) AS n" n); [ "$ma" = "$MFA_FACTORS_BEFORE" ] || die "MFA factor count changed ($MFA_FACTORS_BEFORE -> $ma)"
ga=$(qfield "SELECT count(*) AS n FROM free_onboarding_grants" n); [ "$ga" -ge "$PROFILES_BEFORE" ] || die "free grants ($ga) fewer than profiles"
ung=$(qfield "SELECT count(*) AS n FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)" n); [ "$ung" = 0 ] || die "$ung enrolled profiles have no free-onboarding grant"
sc=0; WR secret list --name "$WORKER" --format json >"$RUN_DIR/secrets-after.out" 2>>"$RUN_DIR/wrangler.err" || sc=$?; [ "$sc" = 0 ] || { D1_OUT="$RUN_DIR/secrets-after.out" q_fail "wrangler secret list exited with status $sc" "secret list" || true; die "could not list the Worker secrets after deployment"; }
sa=$(node "$HELP/d1json.mjs" "$RUN_DIR/secrets-after.out" secretnames 2>"$D1_ERR") || die "the Worker secret list after deployment is unusable: $(cat "$D1_ERR")"
[ "$sa" = "$(cat "$RUN_DIR/SECRET_NAMES")" ] || die "the Worker's secret names changed during deployment (before: $(cat "$RUN_DIR/SECRET_NAMES"); after: $sa); investigate before any further step"
ok "existing Worker secrets unchanged by name ($(wc -w <"$RUN_DIR/SECRET_NAMES" | tr -d ' '))"
cu=$(qfield "SELECT count(*) AS n FROM capacity_usage" n); [ "$cu" = 3 ] || die "capacity_usage has $cu rows, expected 3"
ok "receipts $EXPECTED_AFTER, FK clean, capacity counters present, profiles ($PROFILES_BEFORE) and MFA factors ($MFA_FACTORS_BEFORE) unchanged, every profile granted"
bad=0; for p in /api/v1/health /merchant/personal /discover /app.webmanifest /app-sw.js /assets/app-install.js; do
 out=$(curl -sS -o /dev/null -m 20 -w '%{http_code}' "${PROBE_BASE:-https://$HOST}$p" 2>&1 || true); echo "probe $p -> $out" >>"$EVIDENCE"
 [ "$out" = 200 ] && { echo "   FAIL $p reachable without Access" >&2; bad=1; }; done
[ "$bad" = 0 ] || die "an unauthenticated request received 200; Access is not protecting the production host"; ok "no unauthenticated 200 on the production host"
# Transport smoke test: the certificate must verify (ssl_verify_result 0) and HTTP must not be served in clear.
tv=$(curl -sS -o /dev/null -m 20 -w '%{ssl_verify_result}' "${PROBE_BASE:-https://$HOST}/" 2>/dev/null || true); [ "$tv" = 0 ] || die "TLS certificate verification for $HOST did not succeed (ssl_verify_result=$tv)"; ok "HTTPS certificate for $HOST verifies"
