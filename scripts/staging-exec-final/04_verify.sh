#!/usr/bin/env bash
# Post-deploy verification (read-only) + evidence file. Unauthenticated probes must be stopped by Cloudflare Access (never 200).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
[ -f "$RUN/deploy.done" ] || die "deploy not completed in this run"
E="$RUN/EVIDENCE.txt"; : >"$E"; log(){ echo "$*" | tee -a "$E"; }
NEW=$(cat "$RUN/NEW_VERSION.txt"); log "TCDC-FINAL staging evidence $(date -u +%FT%TZ) source ${SOURCE_COMMIT:0:7}"
log "bookmark: $(cat "$RUN/BOOKMARK.txt")"; log "backup sha256: $(cut -d' ' -f1 "$RUN/BACKUP.SHA256" | head -1)"
log "live version: $(live_version) (expected $NEW)"; [ "$(live_version)" = "$NEW" ] || die "live version differs from the deployed one"
log "receipts: $(sql "SELECT count(*) AS n FROM schema_migrations" | jfield n) (expect 45); fk rows: $(sql "PRAGMA foreign_key_check" | jrows) (expect [])"
log "publication governance objects: $(sql "SELECT (SELECT count(*) FROM publication_approvals) AS approvals,(SELECT count(*) FROM publication_reviews) AS reviews,(SELECT count(*) FROM publication_approval_legacy) AS legacy" | jrows) (expect approvals=legacy=reconcile preview, reviews 0)"
log "0044/0045 objects: $(sql "SELECT (SELECT count(*) FROM sqlite_master WHERE name='session_lifetimes') AS lifetimes,(SELECT count(*) FROM sqlite_master WHERE name='product_media_guarded_delete') AS media_guard" | jrows) (expect lifetimes=1, media_guard=1)"
log "profiles preserved: $(sql "SELECT count(*) AS n FROM pcom_profiles" | jfield n)"
log "MFA enforcement policy rows: $(sql "SELECT count(*) AS n FROM merchant_mfa_policy" | jfield n)"
bad=0
probe(){ out=$(curl -sS -o /dev/null -m 20 -w '%{http_code} %{redirect_url}' "$1" 2>&1 || true); code=${out%% *}; log "probe $2 -> $code ${out#* }"
  case "$code" in 200) log "  FAIL: reachable without Access"; bad=1;; esac; }
for p in /app.webmanifest /app-sw.js /assets/app-install.js /api/v1/health /merchant/personal /discover /transactions /track-order /s/probe /assets/customer-shell.js; do probe "https://$HOST$p" "$p"; done
probe "https://$WORKER.infinicus-llc.workers.dev/" "workers.dev (must not serve)"
[ "$bad" = 0 ] && log "RESULT: no unauthenticated 200" || log "RESULT: FAIL — investigate before any acceptance"
say "Evidence: $E"; echo "Next: sign in through Access, enrol MFA, then follow docs/TCDC-STAGING-FINAL-02-ACCEPTANCE.md and mark each step."
[ "$bad" = 0 ]
