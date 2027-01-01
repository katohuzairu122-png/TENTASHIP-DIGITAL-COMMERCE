#!/usr/bin/env bash
# Orchestrator. MODE=verify-only runs the read-only preflight and the backup proof (no remote change); MODE=deploy additionally migrates, deploys and accepts.
# Reached only through the manually authorized, environment-protected workflow; every step stops the whole run on the first failure.
set -euo pipefail; D="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; MODE="${MODE:-verify-only}"
case "$MODE" in verify-only|deploy) ;; *) echo "STOP: MODE must be verify-only or deploy" >&2; exit 1;; esac
cleanup(){ rm -rf "${RUN_DIR:-/nonexistent}/deploy" 2>/dev/null || true; }; trap cleanup EXIT   # the generated config holds the live values
# A new restricted release must verify every recipient using a separate read-only token before
# Wrangler receives credentials. Do not pass the verification token to any other step.
case "${TCDC_PILOT_EMAIL_ENABLED:-}" in
  ""|false) ;;
  true)
    : "${RUN_DIR:?}" "${SRC_DIR:?}"; mkdir -p "$RUN_DIR"; rm -f "$RUN_DIR/pilot-email-verified"
    [ -f "$SRC_DIR/scripts/pilot-email/verify-destinations.mjs" ] || { echo "STOP: pinned source lacks pilot email support"; exit 1; }
    node "$SRC_DIR/scripts/pilot-email/verify-destinations.mjs"
    touch "$RUN_DIR/pilot-email-verified";;
  *) echo "STOP: invalid pilot email enable flag"; exit 1;;
esac
case "${TCDC_RESEND_EMAIL_ENABLED:-}" in ""|true|false) ;; *) echo "STOP: invalid resend enable flag"; exit 1;; esac
if [ "${TCDC_RESEND_EMAIL_ENABLED:-}" = true ] && [ "${TCDC_PILOT_EMAIL_ENABLED:-}" = true ]; then echo "STOP: resend and the Cloudflare pilot mailer cannot both be enabled"; exit 1; fi
for f in TCDC_EMAIL_NOTIFICATIONS_ENABLED TCDC_PUSH_ENABLED TCDC_SMS_ENABLED; do case "${!f:-}" in ""|true|false) ;; *) echo "STOP: invalid $f flag"; exit 1;; esac; done
[ "${TCDC_SMS_ENABLED:-}" != true ] || { echo "STOP: SMS is not authorized (no provider or spend limit approved)"; exit 1; }
unset TCDC_PILOT_EMAIL_READ_TOKEN
bash "$D/10_preflight.sh"; bash "$D/15_prepare.sh"; bash "$D/20_backup.sh"
if [ "$MODE" = deploy ]; then bash "$D/30_migrate.sh"; bash "$D/40_deploy.sh"; bash "$D/50_accept.sh"; fi
printf '\nMODE=%s COMPLETED. Evidence: %s/EVIDENCE.txt\n' "$MODE" "${RUN_DIR:-?}"
