#!/usr/bin/env bash
# Read-only. Verifies identity, pinned bundle, live baseline and the migration ledger BEFORE anything can change.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
: "${EXPECTED_BASELINE_PREFIX:?expected live Worker version prefix is required}"; BUNDLE="${BUNDLE_FILE:?BUNDLE_FILE required}"
say "Pinned bundle"; got=$(sha256sum "$BUNDLE" | cut -d' ' -f1); [ "$got" = "$BUNDLE_SHA256" ] || die "bundle sha256 $got differs from the pin ${BUNDLE_SHA256:0:16}…: the Worker bundle built on this runner is not the pinned one. Re-pin from a hosted build of the same source commit (see docs/TCDC-STAGING-DEPLOY-WORKFLOW.md); never edit the bundle"; ok "bundle sha256 equals RELEASE.pin"
say "Source migrations equal the pins"
for f in "${MIGRATIONS[@]}"; do h=$(sha256sum "$SRC_DIR/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f differs from RELEASE.pin"; done; ok "0042 and 0043 bytes equal the pins"
say "Cloudflare identity"; wrc=0; WR whoami >"$RUN_DIR/whoami.txt" 2>>"$RUN_DIR/wrangler.err" || wrc=$?; [ "$wrc" = 0 ] || die "wrangler whoami failed (exit $wrc): the Cloudflare credential could not authenticate"; grep -q "$CLOUDFLARE_ACCOUNT_ID" "$RUN_DIR/whoami.txt" || die "credential does not belong to the staging account"; ok "authenticated for the INFINICUS staging account"
say "Database identity"; pm=$(qfield "SELECT count(*) AS n FROM system_metadata WHERE key='product' AND value='TCDC'" n); [ "$pm" = 1 ] || die "database is not the Tentaship Commerce database"; ok "$DB_NAME is a Tentaship Commerce database"
say "Live ledger"
n=$(qfield "SELECT count(*) AS n FROM schema_migrations" n)
case "$n" in "$EXPECTED_BEFORE") echo before >"$RUN_DIR/LEDGER_STATE";; "$EXPECTED_AFTER") echo after >"$RUN_DIR/LEDGER_STATE";; *) die "ledger has $n receipts; expected $EXPECTED_BEFORE (before) or $EXPECTED_AFTER (already migrated)";; esac
state=$(cat "$RUN_DIR/LEDGER_STATE"); rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-baseline.json"
receipts_match_source "$RUN_DIR/receipts-baseline.json" "$n" || die "an applied receipt differs from the pinned source bytes"
fk=$(qrows "PRAGMA foreign_key_check"); [ "$fk" = "[]" ] || die "foreign key violations present"
ok "ledger state '$state' ($n receipts equal source bytes), 0 foreign key violations"
say "Live Worker baseline"; lv=$(live_version); [ -n "$lv" ] || die "could not read the live Worker version"
case "$lv" in $EXPECTED_BASELINE_PREFIX*) ;; *) die "live version $lv is not the expected baseline $EXPECTED_BASELINE_PREFIX…";; esac
echo "$lv" >"$RUN_DIR/BASELINE_VERSION"; ok "live Worker version $lv recorded as the forward-fix reference"
pb=$(qfield "SELECT count(*) AS n FROM pcom_profiles" n); mb=$(qfield "SELECT (SELECT count(*) FROM merchant_mfa_factors)+(SELECT count(*) FROM institutional_mfa_factors) AS n" n)
[[ "$pb" =~ ^[0-9]+$ && "$mb" =~ ^[0-9]+$ ]] || die "protected counts are not integers"
printf 'PROFILES_BEFORE=%s\nMFA_FACTORS_BEFORE=%s\n' "$pb" "$mb" >"$RUN_DIR/COUNTS"
ok "protected counts recorded: $(tr '\n' ' ' <"$RUN_DIR/COUNTS")"
