#!/usr/bin/env bash
# UAT-01/02 step 2 — apply migrations 0040 and 0041 sequentially to STAGING D1 only. Stops on the first discrepancy; never retries. Re-run with --verify-only after a stop in the final verification (read-only; applies nothing).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
[ -f "$RUN/backup.done" ] || die "backup not completed in $RUN (run 01_backup.sh)"
if [ "${1:-}" != "--verify-only" ]; then
confirm "Apply migrations 0040-0041 (publication governance and enforcement) to $DB_NAME (remote, STAGING)? The backup and bookmark are in $RUN." MIGRATE
say "Verify existing receipts against the pinned source"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-before.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==39||bad.length){console.error("receipts:",r.length,"mismatch:",bad.join(","));process.exit(1)}console.log("39 receipts match source bytes")' "$RUN/receipts-before.json" "$RUN/src/migrations" || die "existing receipts do not match the pinned source"
for f in $MIGRATIONS; do
  say "$f"
  have=$(sql "SELECT count(*) AS n FROM schema_migrations WHERE version='$f'" | jfield n)
  [ "$have" = 0 ] || die "$f already has a receipt; state is not the expected prefix. Do not continue; see runbook section A"
  h=$(sha256sum "$RUN/src/migrations/$f" | cut -d' ' -f1); [ "$h" = "${PIN[$f]}" ] || die "$f hash drift"
  # One import = the unchanged migration bytes + its receipt as the LAST statement, so a receipt exists only if every statement ran.
  { cat "$RUN/src/migrations/$f"; printf "\nINSERT INTO schema_migrations(version,sha256) VALUES ('%s','%s');\n" "$f" "$h"; } >"$RUN/apply-$f"
  WR d1 execute "$DB_NAME" --remote --file "$RUN/apply-$f" -y >>"$RUN/migrate.log" 2>&1 || die "$f FAILED (see $RUN/migrate.log). Do NOT continue and do NOT deploy. Follow runbook section A."
  n=$(sql "SELECT count(*) AS n FROM schema_migrations WHERE version='$f' AND sha256='$h'" | jfield n); [ "$n" = 1 ] || die "receipt for $f missing after apply"
  fk=$(sql "PRAGMA foreign_key_check" | jrows); [ "$fk" = "[]" ] || die "FK violations after $f: $fk (runbook section A)"
  ok "$f applied, receipt recorded, foreign_key_check clean"
done
else say "Verify-only mode: no remote change; running the final verification of an already applied 0040-0041"; fi
say "Final schema verification"
[ "$(sql "SELECT count(*) AS n FROM schema_migrations" | jfield n)" = 41 ] || die "receipt count is not 41"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-after.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));let bad=[];for(const x of r){const p=process.argv[2]+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==41||bad.length){console.error(bad.join(","));process.exit(1)}' "$RUN/receipts-after.json" "$RUN/src/migrations" || die "post-migration receipts differ from source"
[ "$(sql "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('publication_approvals','publication_reviews','publication_review_events','entry_lifecycle','entry_lifecycle_events','publication_approval_legacy','catalogue_versions_require_publication_approval','publication_reviews_snapshot_immutable')" | jfield n)" = 8 ] || die "expected 0040/0041 objects are not all present"
log_rec=$(sql "SELECT (SELECT count(*) FROM publication_approvals) AS approvals,(SELECT count(*) FROM publication_approval_legacy) AS legacy" | jrows); echo "reconciled: $log_rec" | tee -a "$RUN/migrate.log"
ok "41 receipts equal source bytes; 0040/0041 objects present; FK clean; reconciliation recorded"
touch "$RUN/migrations.done"
say "MIGRATION COMPLETE. Continue with 03_deploy.sh IN THE SAME MAINTENANCE WINDOW (the OLD Worker would still publish without review; do not leave it serving the new schema longer than needed)."
