#!/usr/bin/env bash
# Read-only. Verifies identity, pinned bundle, live baseline and the migration ledger BEFORE anything can change.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
# Full live baseline is discovered from the fixed production Worker after account/ledger verification.
# Never adopt a browser/user-supplied version. Recheck the exact snapshot before every write.
BUNDLE="${BUNDLE_FILE:?BUNDLE_FILE required}"
say "Pinned bundle"; got=$(sha256sum "$BUNDLE" | cut -d' ' -f1); [ "$got" = "$BUNDLE_SHA256" ] || die "bundle sha256 $got differs from the pin ${BUNDLE_SHA256:0:16}…: the Worker bundle built on this runner is not the pinned one. Re-pin from a hosted build of the same source commit (see docs/TCDC-STAGING-DEPLOY-WORKFLOW.md); never edit the bundle"; ok "bundle sha256 equals RELEASE.pin"
say "Source migrations equal the pins"
for f in "${MIGRATIONS[@]}"; do h=$(sha256sum "$SRC_DIR/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f differs from RELEASE.pin"; done; ok "0047–0049 bytes equal the pins"
say "Cloudflare identity"; wrc=0; WR whoami >"$RUN_DIR/whoami.txt" 2>>"$RUN_DIR/wrangler.err" || wrc=$?; [ "$wrc" = 0 ] || die "wrangler whoami failed (exit $wrc): the Cloudflare credential could not authenticate"; grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN_DIR/whoami.txt" || die "credential does not belong to the production account"; ok "authenticated for the INFINICUS production account"
say "Database identity"; pm=$(qfield "SELECT count(*) AS n FROM system_metadata WHERE key='product' AND value='TCDC'" n); [ "$pm" = 1 ] || die "database is not the Tentaship Commerce database"; ok "$DB_NAME is a Tentaship Commerce database"
say "Live ledger"
n=$(qfield "SELECT count(*) AS n FROM schema_migrations" n)
if [ "$n" = "$EXPECTED_BEFORE" ]; then echo before >"$RUN_DIR/LEDGER_STATE"; elif [ "$n" = "$EXPECTED_AFTER" ]; then echo after >"$RUN_DIR/LEDGER_STATE"; elif [[ " $MID_COUNTS " == *" $n "* ]]; then echo mid >"$RUN_DIR/LEDGER_STATE"; else die "ledger has $n receipts; expected 46, 47, 48 or 49"; fi; echo "$n" >"$RUN_DIR/LEDGER_COUNT"
state=$(cat "$RUN_DIR/LEDGER_STATE"); rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-baseline.json"
receipts_match_source "$RUN_DIR/receipts-baseline.json" "$n" || die "an applied receipt differs from the pinned source bytes"
fk=$(qrows "PRAGMA foreign_key_check"); [ "$fk" = "[]" ] || die "foreign key violations present"
ok "ledger state '$state' ($n receipts equal source bytes), 0 foreign key violations"
say "Live Worker baseline (automatic, read-only)"; lv=$(live_version) || die "could not read the live production Worker version"
[[ "$lv" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || die "the live production Worker returned an invalid version ID; refusing to infer a baseline"
printf '%s\n' "$lv" >"$RUN_DIR/BASELINE_VERSION"
ok "authenticated live production Worker version recorded as full immutable baseline ($lv); no environment variable required"
pb=$(qfield "SELECT count(*) AS n FROM pcom_profiles" n); mb=$(qfield "SELECT (SELECT count(*) FROM merchant_mfa_factors)+(SELECT count(*) FROM institutional_mfa_factors) AS n" n)
[[ "$pb" =~ ^[0-9]+$ && "$mb" =~ ^[0-9]+$ ]] || die "protected counts are not integers"
# Forward recovery from 47–49: the Owner supplies the protected counts from the verified earlier preflight. A fresh 46-receipt release records the live baseline.
for e in EXPECT_PROFILES EXPECT_MFA; do v="${!e:-}"; [ -z "$v" ] || [[ "$v" =~ ^[0-9]{1,6}$ ]] || die "$e must be a whole number"; done
if [ "$state" != before ]; then
  if [ "$state" = mid ]; then [ -n "${EXPECT_PROFILES:-}" ] && [ -n "${EXPECT_MFA:-}" ] || die "the ledger is already at $n receipts (forward recovery): state the protected profile and MFA-factor counts recorded before the migration (workflow inputs expected_profiles and expected_mfa) so their preservation can be verified"; fi
  say "Forward recovery from the migrated database"; ok "ledger already at $n receipts: verified migrations will NOT be applied again"
fi
# Stated counts are a FLOOR: growth since they were recorded (new registrations) is legitimate; only a loss stops the run.
[ -z "${EXPECT_PROFILES:-}" ] || [ "$pb" -ge "$EXPECT_PROFILES" ] || die "protected profiles are $pb, fewer than the recorded minimum $EXPECT_PROFILES: stop and investigate before any deployment"
[ -z "${EXPECT_MFA:-}" ] || [ "$mb" -ge "$EXPECT_MFA" ] || die "MFA factors are $mb, fewer than the recorded minimum $EXPECT_MFA: stop and investigate before any deployment"
ub=$(qfield "SELECT count(*) AS n FROM users" n); bb=$(qfield "SELECT count(*) AS n FROM businesses" n); cb=$(qfield "SELECT count(*) AS n FROM memberships" n)
[[ "$ub" =~ ^[0-9]+$ && "$bb" =~ ^[0-9]+$ && "$cb" =~ ^[0-9]+$ ]] || die "account counts are not integers"
printf 'PROFILES_BEFORE=%s\nMFA_FACTORS_BEFORE=%s\nUSERS_BEFORE=%s\nBUSINESSES_BEFORE=%s\nMEMBERSHIPS_BEFORE=%s\n' "$pb" "$mb" "$ub" "$bb" "$cb" >"$RUN_DIR/COUNTS"
if [ "$state" = after ]; then ung=$(qfield "SELECT count(*) AS n FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)" n); [ "$ung" = 0 ] || die "$ung enrolled profiles have no free-onboarding grant"; ok "every enrolled profile has its free-onboarding grant"; fi
ok "protected counts recorded: $(tr '\n' ' ' <"$RUN_DIR/COUNTS")"
