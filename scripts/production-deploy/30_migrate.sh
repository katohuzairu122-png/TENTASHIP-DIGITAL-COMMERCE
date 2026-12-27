#!/usr/bin/env bash
# Applies migrations 0047 to PRODUCTION D1 only. Each file is imported with its receipt as the LAST statement (a receipt exists only if every
# statement ran). Stops at the first discrepancy; never retries; never deploys on failure. Safe to re-run after success (no change).
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[ "$(cat "$RUN_DIR/LEDGER_STATE" 2>/dev/null)" ] || die "run the preflight first"
# Capture-then-compare: any out-of-band change to the Worker after preflight
# invalidates the approved deployment, even though the baseline is discovered.
[ -s "$RUN_DIR/BASELINE_VERSION" ] || die "no approved preflight baseline snapshot"
before_write=$(live_version) || die "cannot verify production Worker immediately before migration"
[ "$before_write" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || die "production Worker changed since preflight; refuse migration and deployment"
if [ "$(cat "$RUN_DIR/LEDGER_STATE")" = after ]; then ok "ledger already at $EXPECTED_AFTER receipts; no migration applied"; touch "$RUN_DIR/migrations.done"; exit 0; fi
[ -f "$RUN_DIR/backup.done" ] || die "a verified backup is required before any migration"
for f in "${MIGRATIONS[@]}"; do
 say "$f"; have=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f'" n); [ "$have" = 0 ] || die "$f already has a receipt; state is not the expected prefix"
 h=$(sha256sum "$SRC_DIR/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f hash drift"
 { cat "$SRC_DIR/migrations/$f"; printf "\nINSERT INTO schema_migrations(version,sha256) VALUES ('%s','%s');\n" "$f" "$h"; } >"$RUN_DIR/apply-$f"
 WR d1 execute "$DB_NAME" --remote --file "$RUN_DIR/apply-$f" -y >>"$RUN_DIR/migrate.log" 2>&1 || { tail -n 12 "$RUN_DIR/migrate.log" | redact; die "$f FAILED (last Wrangler lines above). Nothing was deployed. Restore decision belongs to the Owner; the bookmark is in the evidence."; }
 got1=$(qfield "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$h'" n); [ "$got1" = 1 ] || die "receipt for $f missing after apply"
 fkc=$(qrows "PRAGMA foreign_key_check"); [ "$fkc" = "[]" ] || die "foreign key violations after $f"
 ok "$f applied, receipt recorded, foreign_key_check clean"
done
rcpt=$(qrows "SELECT version,sha256 FROM schema_migrations ORDER BY version"); printf '%s\n' "$rcpt" >"$RUN_DIR/receipts-after.json"
receipts_match_source "$RUN_DIR/receipts-after.json" "$EXPECTED_AFTER" || die "receipts after apply do not equal the pinned source"
objs=$(qfield "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('capacity_usage','capacity_profiles_insert','capacity_profiles_delete','capacity_entries_insert','capacity_entries_delete','capacity_entries_archive','capacity_entries_unarchive','capacity_media_insert','capacity_media_delete','capacity_media_r2_insert','capacity_media_r2_delete','product_media_r2','product_media_r2_immutable','product_media_r2_key')" n); [ "$objs" = 14 ] || die "capacity objects are incomplete after the migration ($objs of 9)"
drift=$(qrows "SELECT c.resource FROM capacity_usage c WHERE c.used<>CASE c.resource WHEN 'profiles' THEN (SELECT COUNT(*) FROM pcom_profiles) WHEN 'entries' THEN (SELECT COUNT(*) FROM catalogue_entries e WHERE NOT EXISTS(SELECT 1 FROM entry_lifecycle x WHERE x.business_id=e.business_id AND x.catalogue_id=e.catalogue_id AND x.entry_id=e.id AND x.state='archived')) WHEN 'media_bytes' THEN (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects)+(SELECT COALESCE(SUM(size_bytes),0) FROM product_media_r2) ELSE (SELECT COALESCE(SUM(CASE WHEN length(png)=1 THEN 0 ELSE length(png) END),0) FROM product_media_objects) END"); [ "$drift" = "[]" ] || die "capacity counters differ from the authoritative counts after the migration"
ok "$EXPECTED_AFTER receipts equal source bytes; 0047 capacity counters present; counters equal the authoritative counts"; touch "$RUN_DIR/migrations.done"
