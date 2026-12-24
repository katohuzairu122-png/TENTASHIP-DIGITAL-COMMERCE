#!/usr/bin/env bash
# Records the Time Travel bookmark, exports staging D1 and PROVES the export is a loadable, complete copy before any migration is allowed.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
WR d1 time-travel info "$DB_NAME" --json >"$RUN_DIR/time-travel.json" 2>>"$RUN_DIR/wrangler.err" || die "time-travel info failed"
BM=$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");const j=JSON.parse(s.slice(s.search(/[\[{]/)));console.log(j.bookmark||"")' "$RUN_DIR/time-travel.json"); [ -n "$BM" ] || die "no Time Travel bookmark"
echo "$BM" >"$RUN_DIR/BOOKMARK"; ok "Time Travel bookmark recorded"
f="$RUN_DIR/staging-pre-release.sql"; rm -f "$f"
WR d1 export "$DB_NAME" --remote --output "$f" -y >"$RUN_DIR/export.log" 2>&1 || { tail -5 "$RUN_DIR/export.log" | redact; die "export failed"; }
[ -s "$f" ] || die "export is empty"; chmod 600 "$f" 2>/dev/null || true
names=$(sql "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name" | jrows | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(r=>r.name).join(" ")))')
[ -n "$names" ] || die "could not list tables"
union=""; for t in $names; do [[ "$t" =~ ^[a-z0-9_]+$ ]] || die "unexpected table name"; union="${union:+$union UNION ALL }SELECT '$t' AS t,count(*) AS c FROM \"$t\""; done
sql "$union" | jrows | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o={};for(const r of JSON.parse(s))o[r.t]=r.c;console.log(JSON.stringify(o))})' >"$RUN_DIR/counts-at-export.json"
python3 "$HERE/verify_backup.py" "$f" "$RUN_DIR/counts-at-export.json" >"$RUN_DIR/backup-verify.txt" || die "backup integrity verification failed: $(tail -1 "$RUN_DIR/backup-verify.txt" 2>/dev/null)"
( cd "$RUN_DIR" && sha256sum staging-pre-release.sql >BACKUP.SHA256 ); ok "$(cat "$RUN_DIR/backup-verify.txt"); sha256 $(cut -c1-16 "$RUN_DIR/BACKUP.SHA256")…"; touch "$RUN_DIR/backup.done"
