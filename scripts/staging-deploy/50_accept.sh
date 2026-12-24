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
ok "receipts $EXPECTED_AFTER, FK clean, profiles ($PROFILES_BEFORE) and MFA factors ($MFA_FACTORS_BEFORE) unchanged, every profile granted"
bad=0; for p in /api/v1/health /merchant/personal /discover /app.webmanifest /app-sw.js /assets/app-install.js; do
 out=$(curl -sS -o /dev/null -m 20 -w '%{http_code}' "${PROBE_BASE:-https://$HOST}$p" 2>&1 || true); echo "probe $p -> $out" >>"$EVIDENCE"
 [ "$out" = 200 ] && { echo "   FAIL $p reachable without Access" >&2; bad=1; }; done
[ "$bad" = 0 ] || die "an unauthenticated request received 200; Access is not protecting the staging host"; ok "no unauthenticated 200 on the staging host"
