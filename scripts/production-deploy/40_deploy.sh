#!/usr/bin/env bash
# Deploys the bundle and config that 15_prepare.sh ALREADY verified. The config omits routes (custom domain untouched), keeps workers.dev/preview off and never reaches Git or the evidence.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
: "${BUNDLE_FILE:?}"; [ -f "$RUN_DIR/migrations.done" ] || die "migrations are not complete; refusing to deploy"; [ -f "$RUN_DIR/deploy.ready" ] || die "the deployment inputs were not verified before the migration; refusing to deploy"
D="$RUN_DIR/deploy"; trap 'rm -rf "$D/wrangler.jsonc"' EXIT; [ -f "$D/wrangler.jsonc" ] || die "the verified deployment config is missing"
lv=$(live_version); [ "$lv" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || [ "$lv" = "$(cat "$RUN_DIR/NEW_VERSION" 2>/dev/null || echo none)" ] || die "live version changed during the run ($lv); stop"
cmp -s "$D/out/index.mjs" "$BUNDLE_FILE" || die "the verified bundle changed after the dry run"
( cd "$D" && WR deploy -c "$D/wrangler.jsonc" --message "TCDC-PRODUCTION ${SOURCE_COMMIT:0:7}" ) >"$RUN_DIR/deploy.log" 2>&1 || { redact <"$RUN_DIR/deploy.log" | tail -15; die "deploy FAILED after migration. Forward-fix only: see the runbook. Never promote a version older than 0037."; }
NEW=$(grep -oE 'Current Version ID: [0-9a-f-]{36}' "$RUN_DIR/deploy.log" | awk '{print $4}' | tail -1); redact <"$RUN_DIR/deploy.log" >"$RUN_DIR/deploy.redacted.log"; rm -f "$RUN_DIR/deploy.log"
[ -n "$NEW" ] || die "could not read the new version id"; echo "$NEW" >"$RUN_DIR/NEW_VERSION"; ok "deployed Worker version $NEW (baseline was $(cat "$RUN_DIR/BASELINE_VERSION"))"; touch "$RUN_DIR/deploy.done"
