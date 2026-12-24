#!/usr/bin/env bash
# Deploys the VERIFIED bundle + pinned asset set. The config omits routes (custom domain untouched), keeps workers.dev/preview off and never reaches Git or the evidence.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
: "${BUNDLE_FILE:?}" "${TCDC_NAMESPACE:?}" "${TCDC_ACCESS_AUD:?}"; [ -f "$RUN_DIR/migrations.done" ] || die "migrations are not complete; refusing to deploy"
D="$RUN_DIR/deploy"; trap 'rm -rf "$D/wrangler.jsonc"' EXIT; rm -rf "$D"
lv=$(live_version); [ "$lv" = "$(cat "$RUN_DIR/BASELINE_VERSION")" ] || [ "$lv" = "$(cat "$RUN_DIR/NEW_VERSION" 2>/dev/null || echo none)" ] || die "live version changed during the run ($lv); stop"
export ASSET_COUNT; node "$SRC_DIR/scripts/staging-exec-final/gen_config.mjs" "$SRC_DIR" "$D" "$BUNDLE_FILE" >/dev/null || die "config generation failed"
( cd "$D" && WR deploy --dry-run --outdir "$D/out" -c "$D/wrangler.jsonc" >"$RUN_DIR/dry-run.log" 2>&1 ) || { redact <"$RUN_DIR/dry-run.log" | tail -15; die "dry run failed"; }
cmp -s "$D/out/index.mjs" "$BUNDLE_FILE" || die "Wrangler would upload bytes different from the verified bundle"
grep -q "Read $ASSET_COUNT files" "$RUN_DIR/dry-run.log" || die "asset count is not $ASSET_COUNT"
for b in "env.DB (tentaship-commerce-db-staging)" "env.MEDIA (tentaship-commerce-media-staging)" env.ASSETS TCDC_ENVIRONMENT TCDC_RUNTIME TCDC_EXPIRY_ENABLED TCDC_STAGING_HOST TCDC_ACCESS_ISSUER TCDC_NAMESPACE TCDC_ACCESS_AUD; do grep -qF "$b" "$RUN_DIR/dry-run.log" || die "binding or variable missing from the dry run: $b"; done
redact <"$RUN_DIR/dry-run.log" >"$RUN_DIR/dry-run.redacted.log"; rm -f "$RUN_DIR/dry-run.log"; ok "dry run uploads the verified bundle unchanged with $ASSET_COUNT assets and the expected bindings"
( cd "$D" && WR deploy -c "$D/wrangler.jsonc" --message "TCDC-FINAL ${SOURCE_COMMIT:0:7}" ) >"$RUN_DIR/deploy.log" 2>&1 || { redact <"$RUN_DIR/deploy.log" | tail -15; die "deploy FAILED after migration. Forward-fix only: see the runbook. Never promote a version older than 0037."; }
NEW=$(grep -oE 'Current Version ID: [0-9a-f-]{36}' "$RUN_DIR/deploy.log" | awk '{print $4}' | tail -1); redact <"$RUN_DIR/deploy.log" >"$RUN_DIR/deploy.redacted.log"; rm -f "$RUN_DIR/deploy.log"
[ -n "$NEW" ] || die "could not read the new version id"; echo "$NEW" >"$RUN_DIR/NEW_VERSION"; ok "deployed Worker version $NEW (baseline was $(cat "$RUN_DIR/BASELINE_VERSION"))"; touch "$RUN_DIR/deploy.done"
