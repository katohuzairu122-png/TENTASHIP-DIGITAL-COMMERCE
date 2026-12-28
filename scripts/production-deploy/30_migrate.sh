#!/usr/bin/env bash
# Applies only missing migrations 0047–0049 to PRODUCTION D1 only. Each file is imported with its receipt as the LAST statement (a receipt exists only if every
# statement ran). Stops at the first discrepancy; never retries; never deploys on failure. Safe to re-run after success (no change).
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[ "$(cat "$RUN_DIR/LEDGER_STATE" 2>/dev/null)" ] || die "run the preflight first"
# Capture-then-compare: any out-of-band change to the Worker after preflight
# invalidates the approved deployment, even though the baseline is discovered.
[ -s "$RUN_DIR/BASELINE_VERSION" ] || die "no approved preflight baseline snapshot"
before_write=$(live_version) || die "cannot verify production Worker immediately before migration"
[ "$before_write" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || die "production Worker changed since preflight; refuse migration and deployment"
[ -f "$RUN_DIR/backup.done" ] || die "a verified backup is required before any migration"
[ -s "$RUN_DIR/LEDGER_COUNT" ] || die "no verified preflight ledger count"
initial=$(cat "$RUN_DIR/LEDGER_COUNT"); ledger="$initial"
current=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); [ "$current" = "$(cat "$RUN_DIR/receipts-baseline.json")" ] || die "migration ledger changed since preflight"
for f in "${MIGRATIONS[@]}"; do
 say "$f"; num="${f:0:4}"; have=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f'" n)
 if [ "$((10#$num))" -le "$initial" ]; then
  [ "$have" = 1 ] || die "$f expected receipt missing"
  hh=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$(PIN_OF "$f")'" n); [ "$hh" = 1 ] || die "$f receipt differs from the pin"
  ok "$f already applied (verified receipt); skipped"; continue
 fi
 [ "$have" = 0 ] && [ "$((10#$num))" = "$((ledger+1))" ] || die "$f is not the next unapplied migration"
 before_write=$(live_version) || die "cannot verify production Worker before $f"
 [ "$before_write" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || die "production Worker changed since preflight"
 [ "$(qfield "SELECT count(*) AS n FROM schema_migrations" n)" = "$ledger" ] || die "migration ledger changed during the run"
 h=$(sha256sum "$SRC_DIR/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f hash drift"
 { cat "$SRC_DIR/migrations/$f"; printf "\nINSERT INTO schema_migrations(version,sha256) VALUES ('%s','%s');\n" "$f" "$h"; } >"$RUN_DIR/apply-$f"
 WR d1 execute "$DB_NAME" --remote --file "$RUN_DIR/apply-$f" -y >>"$RUN_DIR/migrate.log" 2>&1 || { tail -n 12 "$RUN_DIR/migrate.log" | redact; die "$f FAILED (last Wrangler lines above). Nothing was deployed. Restore decision belongs to the Owner; the bookmark is in the evidence."; }
 got1=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$h'" n); [ "$got1" = 1 ] || die "receipt for $f missing after apply"
 fkc=$(qrows "PRAGMA foreign_key_check"); [ "$fkc" = "[]" ] || die "foreign key violations after $f"
 ledger=$((ledger+1)); ok "$f applied, receipt recorded, foreign_key_check clean"
done
rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-after.json"
receipts_match_source "$RUN_DIR/receipts-after.json" "$EXPECTED_AFTER" || die "receipts after apply do not equal the pinned source"
objs=$(qfield "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('product_media_r2', 'product_media_r2_key', 'product_media_r2_immutable', 'capacity_usage', 'capacity_profiles_insert', 'capacity_profiles_delete', 'capacity_entries_insert', 'capacity_entries_delete', 'capacity_entries_archive', 'capacity_entries_unarchive', 'capacity_media_insert', 'capacity_media_delete', 'capacity_media_r2_insert', 'capacity_media_r2_delete', 'promotion_media', 'promotion_media_immutable', 'promotion_media_no_delete', 'promotion_media_cap', 'promotions', 'promotions_public', 'promotions_media_kind_insert', 'promotions_media_kind_update', 'promotions_image_no_poster', 'promotions_live_limit_insert', 'promotions_live_limit_update', 'promotions_archived_terminal', 'promotions_revision_step', 'promotions_no_delete', 'promotion_events', 'promotion_events_by_promotion', 'promotion_events_immutable', 'promotion_events_no_delete', 'email_delivery_outcomes', 'email_delivery_outcomes_user', 'email_delivery_outcomes_time', 'email_delivery_outcomes_no_update', 'email_delivery_outcomes_no_delete', 'account_email_changes', 'account_email_changes_user', 'account_email_changes_no_update', 'account_email_changes_no_delete')" n); [ "$objs" = 41 ] || die "0047–0049 objects incomplete ($objs of 41)"
drift=$(qrows "SELECT c.resource FROM capacity_usage c WHERE c.used<>CASE c.resource WHEN 'profiles' THEN (SELECT COUNT(*) FROM pcom_profiles) WHEN 'entries' THEN (SELECT COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived')) WHEN 'media_bytes' THEN (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects)+(SELECT COALESCE(SUM(size_bytes),0) FROM product_media_r2) ELSE (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects) END"); [ "$drift" = "[]" ] || die "capacity counters differ from the authoritative counts after the migration"
ok "$EXPECTED_AFTER receipts equal source bytes; 0047–0049 schema present; capacity counters present; counters equal the authoritative counts"; touch "$RUN_DIR/migrations.done"
