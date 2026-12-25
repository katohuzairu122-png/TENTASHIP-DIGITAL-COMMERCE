#!/usr/bin/env bash
# One-command orchestrator: preflight -> backup -> migrate (0044, 0045) -> deploy -> verify, each with its own typed confirmation and stop-on-failure.
# Owner-run only, from a clean checkout of the pinned commit, in Git Bash. It never skips a confirmation and never retries a failed step.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for s in 00_preflight.sh 01_backup.sh 02_migrate.sh 03_deploy.sh 04_verify.sh; do
  printf '\n######## %s ########\n' "$s"
  bash "$HERE/$s" || { printf '\nSTOPPED at %s. Nothing after it ran. Read the message above; do not continue by hand without the runbook.\n' "$s" >&2; exit 1; }
done
printf '\nALL STEPS COMPLETED. Send the EVIDENCE.txt contents (no secrets are in it) to record acceptance.\n'
