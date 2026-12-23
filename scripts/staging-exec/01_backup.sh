#!/usr/bin/env bash
# FINAL-01C step 1 — record the D1 Time Travel bookmark and take a verified private SQL export. Read-only on Cloudflare.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
confirm "Create the backup in $RUN (private; never commit or share it)?" BACKUP
say "Time Travel bookmark"
WR d1 time-travel info "$DB_NAME" --json >"$RUN/time-travel.json" 2>>"$RUN/wrangler.err" || die "time-travel info failed"
BM=$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");const j=JSON.parse(s.slice(s.search(/[\[{]/)));console.log(j.bookmark||"")' "$RUN/time-travel.json"); [ -n "$BM" ] || die "no bookmark in time-travel output"
echo "$BM" >"$RUN/BOOKMARK.txt"; ok "bookmark $BM"
say "Export"
# Keep any earlier export from a previous attempt (still a valid pre-migration copy) instead of overwriting or tripping over it.
if [ -e "$RUN/staging-pre-0034.sql" ]; then mv "$RUN/staging-pre-0034.sql" "$RUN/staging-pre-0034.previous-$(date -u +%H%M%S).sql"; ok "earlier export moved aside"; fi
WR d1 export "$DB_NAME" --remote --output "$RUN/staging-pre-0034.sql" -y >"$RUN/export.log" 2>&1 || { echo "--- last lines of the Wrangler error:"; tail -15 "$RUN/export.log" | redact; die "export failed (full log: $RUN/export.log)"; }
f="$RUN/staging-pre-0034.sql"; [ -s "$f" ] || die "export is empty"
tables=$(grep -cE '^CREATE TABLE' "$f" || true); rec=$(grep -cE '^INSERT INTO "?schema_migrations"?' "$f" || true)
# staging has 100 tables in sqlite_master = 98 user tables + _cf_KV + sqlite_sequence (internal, never exported); read-only query 2026-12-23.
[ "$tables" -eq 98 ] || die "export has $tables CREATE TABLE statements (expected exactly 98 user tables)"; [ "$rec" -eq 33 ] || die "export has $rec receipt rows (expected 33)"
ok "export: $tables CREATE TABLE, $rec receipt rows, $(wc -c <"$f") bytes"
( cd "$RUN" && sha256sum staging-pre-0034.sql BOOKMARK.txt >BACKUP.SHA256 ); chmod 600 "$f" 2>/dev/null || true
cat "$RUN/BACKUP.SHA256"; touch "$RUN/backup.done"
say "BACKUP VERIFIED. Copy $f to a second private location if you wish, then run 02_migrate.sh"
