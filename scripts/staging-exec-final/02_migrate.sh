#!/usr/bin/env bash
# FINAL step 2 — apply migrations 0044, 0045 then 0046 ONLY to STAGING D1. Additive: new table, triggers; the RFINAL Worker keeps working unchanged until 03_deploy.sh.
# Stops on the first discrepancy; never retries. --verify-only re-runs the final verification of an already applied 0044-0046 (read-only).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
[ -f "$RUN/backup.done" ] || die "backup not completed in $RUN (run 01_backup.sh)"
if [ "${1:-}" != "--verify-only" ]; then
confirm "Apply migrations 0044 (session policy), 0045 (media cleanup) and 0046 (trust and support) to $DB_NAME (remote, STAGING)? The backup and bookmark are in $RUN." MIGRATE
say "Verify existing receipts against the pinned source"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-before.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==Number(process.argv[3])||bad.length){console.error("receipts:",r.length,"mismatch:",bad.join(","));process.exit(1)}' "$RUN/receipts-before.json" "$RUN/src/migrations" "$EXPECTED_RECEIPTS_BEFORE" || die "existing receipts do not equal the pinned source"
for f in "${MIGRATIONS[@]}"; do
say "$f"
have=$(sql "SELECT count(*) AS n FROM schema_migrations WHERE version='$f'" | jfield n)
[ "$have" = 0 ] || die "$f already has a receipt; state is not the expected prefix. Do not continue; use --verify-only if it was applied by this release"
h=$(sha256sum "$RUN/src/migrations/$f" | cut -d' ' -f1); [ "$h" = "$(PIN_OF "$f")" ] || die "$f hash drift ($h)"
# One import = the unchanged migration bytes + its receipt as the LAST statement, so a receipt exists only if every statement ran.
{ cat "$RUN/src/migrations/$f"; printf "\nINSERT INTO schema_migrations(version,sha256) VALUES ('%s','%s');\n" "$f" "$h"; } >"$RUN/apply-$f"
WR d1 execute "$DB_NAME" --remote --file "$RUN/apply-$f" -y >>"$RUN/migrate.log" 2>&1 || die "$f FAILED (see $RUN/migrate.log). Do NOT continue and do NOT deploy. Restore decisions need the Owner (Time Travel bookmark is in $RUN/BOOKMARK.txt)."
n=$(sql "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$h'" | jfield n); [ "$n" = 1 ] || die "receipt for $f missing after apply"
fk=$(sql "PRAGMA foreign_key_check" | jrows); [ "$fk" = "[]" ] || die "FK violations after $f: $fk"
ok "$f applied, receipt recorded, foreign_key_check clean"
done
else say "Verify-only mode: no remote change"; fi
say "Final schema verification"
[ "$(sql "SELECT count(*) AS n FROM schema_migrations" | jfield n)" = "$EXPECTED_RECEIPTS_AFTER" ] || die "receipt count is not $EXPECTED_RECEIPTS_AFTER"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-after.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));let bad=[];for(const x of r){const p=process.argv[2]+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==Number(process.argv[3])||bad.length){console.error(bad.join(","));process.exit(1)}' "$RUN/receipts-after.json" "$RUN/src/migrations" "$EXPECTED_RECEIPTS_AFTER" || die "receipts after apply do not equal the pinned source"
[ "$(sql "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('session_lifetimes','sessions_lifetime_on_insert','sessions_lifetime_on_delete','product_media_guarded_delete','business_verification','business_hours','trust_reports','disputes','platform_announcements','capacity_usage','product_media_r2','capacity_profiles_insert','capacity_media_r2_insert')" | jfield n)" = 13 ] || die "expected 0044-0047 objects are not all present"
ok "$EXPECTED_RECEIPTS_AFTER receipts equal source bytes; 0044-0046 objects present; FK clean"
touch "$RUN/migrations.done"
say "MIGRATION COMPLETE. Continue with 03_deploy.sh. The previous Worker still works with this additive schema, so a stop here is safe."
