#!/usr/bin/env bash
# Applies migrations 0044 to 0052 in order (only those without a receipt) to STAGING D1 only. Each file is imported with its receipt as the LAST statement (a receipt exists only if every
# statement ran). Stops at the first discrepancy; never retries; never deploys on failure. Safe to re-run after success (no change).
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[ "$(cat "$RUN_DIR/LEDGER_STATE" 2>/dev/null)" ] || die "run the preflight first"
# Capture-then-compare: any out-of-band change to the Worker after preflight
# invalidates the approved deployment, even though the baseline is discovered.
[ -s "$RUN_DIR/BASELINE_VERSION" ] || die "no approved preflight baseline snapshot"
before_write=$(live_version) || die "cannot verify staging Worker immediately before migration"
[ "$before_write" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || die "staging Worker changed since preflight; refuse migration and deployment"
if [ "$(cat "$RUN_DIR/LEDGER_STATE")" = after ]; then ok "ledger already at $EXPECTED_AFTER receipts; no migration applied"; touch "$RUN_DIR/migrations.done"; exit 0; fi
[ -f "$RUN_DIR/backup.done" ] || die "a verified backup is required before any migration"
for f in "${MIGRATIONS[@]}"; do
 say "$f"; have=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f'" n)
 if [ "$have" != 0 ]; then [ "$(cat "$RUN_DIR/LEDGER_STATE")" = mid ] || die "$f already has a receipt; state is not the expected prefix"; hh=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$(PIN_OF "$f")'" n); [ "$hh" = 1 ] || die "$f receipt differs from the pin"; ok "$f already applied (verified receipt); skipped"; continue; fi
 h=$(sha256sum "$SRC_DIR/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f hash drift"
 { cat "$SRC_DIR/migrations/$f"; printf "\nINSERT INTO schema_migrations(version,sha256) VALUES ('%s','%s');\n" "$f" "$h"; } >"$RUN_DIR/apply-$f"
 WR d1 execute "$DB_NAME" --remote --file "$RUN_DIR/apply-$f" -y >>"$RUN_DIR/migrate.log" 2>&1 || { tail -n 12 "$RUN_DIR/migrate.log" | redact; die "$f FAILED (last Wrangler lines above). Nothing was deployed. Restore decision belongs to the Owner; the bookmark is in the evidence."; }
 got1=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$h'" n); [ "$got1" = 1 ] || die "receipt for $f missing after apply"
 fkc=$(qrows "PRAGMA foreign_key_check"); [ "$fkc" = "[]" ] || die "foreign key violations after $f"
 ok "$f applied, receipt recorded, foreign_key_check clean"
done
rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-after.json"
receipts_match_source "$RUN_DIR/receipts-after.json" "$EXPECTED_AFTER" || die "receipts after apply do not equal the pinned source"
objs=$(qfield "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('session_lifetimes','sessions_lifetime_on_insert','sessions_lifetime_on_delete','product_media_guarded_delete','business_verification','business_hours','trust_reports','disputes','platform_announcements','capacity_usage','product_media_r2','capacity_profiles_insert','capacity_media_r2_insert','promotions','promotion_media','promotion_events','email_delivery_outcomes','account_email_changes','business_profile_details','catalogue_display_order','decision_notices','decision_notice_reads','ordering_preferences','publication_reviews_decision_notice','order_limit_default','order_limits','commerce_orders_open_cap','order_notification_subscriptions','notification_outbox','notification_outbox_due','notification_receipts','notification_receipts_no_update','notification_receipts_no_delete','commerce_orders_notify','business_followers','business_followers_limit','business_followers_immutable')" n); [ "$objs" = 37 ] || die "expected 0044-0052 objects are not all present"
un=$(qfield "SELECT count(*) AS n FROM pcom_profiles p WHERE NOT EXISTS(SELECT 1 FROM free_onboarding_grants g WHERE g.business_id=p.business_id)" n); [ "$un" = 0 ] || die "$un enrolled profiles have no free-onboarding grant"
ok "$EXPECTED_AFTER receipts equal source bytes; 0044-0052 objects present; every enrolled profile has its grant"; touch "$RUN_DIR/migrations.done"
