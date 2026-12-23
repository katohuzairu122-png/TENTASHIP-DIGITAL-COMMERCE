#!/usr/bin/env bash
# FINAL-01C step 2 — apply migrations 0034..0039 sequentially to STAGING D1 only. Stops on the first discrepancy; never retries.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
[ -f "$RUN/backup.done" ] || die "backup not completed in $RUN (run 01_backup.sh)"
confirm "Apply migrations 0034-0039 to $DB_NAME (remote, STAGING)? The backup and bookmark are in $RUN." MIGRATE
say "Verify existing receipts against the pinned source"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-before.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));const d=process.argv[2];let bad=[];for(const x of r){const p=d+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==33||bad.length){console.error("receipts:",r.length,"mismatch:",bad.join(","));process.exit(1)}console.log("33 receipts match source bytes")' "$RUN/receipts-before.json" "$RUN/src/migrations" || die "existing receipts do not match the pinned source"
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
say "Final schema verification"
[ "$(sql "SELECT count(*) AS n FROM schema_migrations" | jfield n)" = 39 ] || die "receipt count is not 39"
sql "SELECT version,sha256 FROM schema_migrations ORDER BY version" | jrows >"$RUN/receipts-after.json"
node -e 'const fs=require("fs"),c=require("crypto");const r=JSON.parse(fs.readFileSync(process.argv[1]));let bad=[];for(const x of r){const p=process.argv[2]+"/"+x.version;if(!fs.existsSync(p)||c.createHash("sha256").update(fs.readFileSync(p)).digest("hex")!==x.sha256)bad.push(x.version)}if(r.length!==39||bad.length){console.error(bad.join(","));process.exit(1)}' "$RUN/receipts-after.json" "$RUN/src/migrations" || die "post-migration receipts differ from source"
[ "$(sql "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('merchant_mfa_policy','request_messages','business_contacts','order_delivery_locations','booking_attendance_outcomes','sessions_require_mfa_proof')" | jfield n)" = 6 ] || die "expected new objects missing"
ok "39 receipts equal source bytes; new tables and trigger sessions_require_mfa_proof present; FK clean"
touch "$RUN/migrations.done"
say "FINAL-01C COMPLETE. Continue with 03_deploy.sh IN THE SAME MAINTENANCE WINDOW (the old Worker cannot mint sessions for MFA holders; none exist yet)."
