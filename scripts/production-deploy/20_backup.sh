#!/usr/bin/env bash
# Records the Time Travel bookmark, exports production D1 and PROVES the export is a loadable, complete copy before any migration is allowed.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
WR d1 time-travel info "$DB_NAME" --json >"$RUN_DIR/time-travel.json" 2>>"$RUN_DIR/wrangler.err" || { rc=$?; D1_OUT="$RUN_DIR/time-travel.json" q_fail "wrangler time-travel info exited with status $rc" "time-travel info" || true; die "time-travel info failed"; }
BM=$(node "$HELP/d1json.mjs" "$RUN_DIR/time-travel.json" bookmark 2>"$D1_ERR") || { D1_OUT="$RUN_DIR/time-travel.json" q_fail "$(cat "$D1_ERR")" "time-travel info" || true; die "no usable Time Travel bookmark"; }
echo "$BM" >"$RUN_DIR/BOOKMARK"; ok "Time Travel bookmark recorded"
f="$RUN_DIR/production-pre-release.sql"; rm -f "$f"
WR d1 export "$DB_NAME" --remote --output "$f" -y >"$RUN_DIR/export.log" 2>&1 || { tail -5 "$RUN_DIR/export.log" | redact; die "export failed"; }
[ -s "$f" ] || die "export is empty"; chmod 600 "$f" 2>/dev/null || true
# D1 accepts at most 5 terms in one compound SELECT ("too many terms in compound SELECT", verified against the production database), so the live per-table
# counts are read in chunks of 5 and merged; the merge refuses a missing, duplicated or non-integer count.
COMPOUND_MAX=5
names=$(qcolumn "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name" name)
[ -n "$names" ] || die "could not list tables"; printf '%s\n' "$names" >"$RUN_DIR/table-names.txt"
chunks="$RUN_DIR/count-chunks.jsonl"; : >"$chunks"; union=""; k=0
flush_counts(){ [ -n "$union" ] || return 0; local r; r=$(qrows "$union"); printf '%s\n' "$(printf '%s' "$r" | tr -d '\n')" >>"$chunks"; union=""; k=0; }
for t in $names; do [[ "$t" =~ ^[a-z0-9_]+$ ]] || die "unexpected table name"; union="${union:+$union UNION ALL }SELECT '$t' AS t,count(*) AS c FROM \"$t\""; k=$((k+1)); [ "$k" -lt "$COMPOUND_MAX" ] || flush_counts; done; flush_counts
node "$HELP/d1json.mjs" mergecounts "$RUN_DIR/table-names.txt" "$chunks" >"$RUN_DIR/counts-at-export.json" 2>"$D1_ERR" || die "per-table counts are unusable: $(cat "$D1_ERR")"
python3 "$HELP/verify_backup.py" "$f" "$RUN_DIR/counts-at-export.json" "$RUN_DIR/COUNTS" "$(cat "$RUN_DIR/LEDGER_STATE")" "$(cat "$RUN_DIR/LEDGER_COUNT")" >"$RUN_DIR/backup-verify.txt" 2>&1 || die "backup integrity verification failed: $(tail -1 "$RUN_DIR/backup-verify.txt" 2>/dev/null)"
( cd "$RUN_DIR" && sha256sum production-pre-release.sql >BACKUP.SHA256 ); ok "$(cat "$RUN_DIR/backup-verify.txt"); sha256 $(cut -c1-16 "$RUN_DIR/BACKUP.SHA256")…"; touch "$RUN_DIR/backup.done"
