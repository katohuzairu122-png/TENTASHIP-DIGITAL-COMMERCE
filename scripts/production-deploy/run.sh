#!/usr/bin/env bash
# Orchestrator. MODE=verify-only runs the read-only preflight and the backup proof (no remote change); MODE=deploy additionally migrates, deploys and accepts.
# Reached only through the manually authorized, environment-protected workflow; every step stops the whole run on the first failure.
set -euo pipefail; D="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; MODE="${MODE:-verify-only}"
case "$MODE" in verify-only|deploy) ;; *) echo "STOP: MODE must be verify-only or deploy" >&2; exit 1;; esac
cleanup(){ rm -rf "${RUN_DIR:-/nonexistent}/deploy" 2>/dev/null || true; }; trap cleanup EXIT   # the generated config holds the live values
bash "$D/10_preflight.sh"; bash "$D/15_prepare.sh"; bash "$D/20_backup.sh"
if [ "$MODE" = deploy ]; then bash "$D/30_migrate.sh"; bash "$D/40_deploy.sh"; bash "$D/50_accept.sh"; fi
printf '\nMODE=%s COMPLETED. Evidence: %s/EVIDENCE.txt\n' "$MODE" "${RUN_DIR:-?}"
