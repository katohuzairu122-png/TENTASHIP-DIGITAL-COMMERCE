#!/usr/bin/env bash
# FINAL deployment — deploy the VERIFIED Worker bundle + $ASSET_COUNT static assets to the staging Worker. Preserves bindings, secrets, Access, custom
# domain (config has no routes) and keeps workers.dev/preview URLs disabled. Namespace and Access AUD are prompted, never stored in Git.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"; need_run
[ -f "$RUN/backup.done" ] || die "backup not completed in this run (01_backup.sh)"
[ -f "$RUN/migrations.done" ] || die "migrations 0044/0045 not completed in this run (02_migrate.sh)"
D="$RUN/deploy"; trap 'rm -f "$D/wrangler.jsonc"' EXIT
say "Live baseline must still be $BASELINE_VERSION"
lv=$(live_version); [ "$lv" = "$BASELINE_VERSION" ] || die "live version is '$lv' (expected $BASELINE_VERSION). Stop; do not deploy."
WR versions view "$BASELINE_VERSION" --name "$WORKER" --json 2>>"$RUN/wrangler.err" | redact >"$RUN/baseline-version.redacted.json"; ok "baseline recorded (values redacted)"
say "Live values (copy them from the Worker Settings page; input is hidden)"
if [ -z "${TCDC_NAMESPACE:-}" ]; then read -rsp "TCDC_NAMESPACE (32 hex): " TCDC_NAMESPACE; echo; fi
if [ -z "${TCDC_ACCESS_AUD:-}" ]; then read -rsp "TCDC_ACCESS_AUD (Access application AUD): " TCDC_ACCESS_AUD; echo; fi
export TCDC_NAMESPACE TCDC_ACCESS_AUD
rm -rf "$D"; node "$HERE/gen_config.mjs" "$RUN/src" "$D" "$RUN/worker.bundle.mjs" || die "config generation failed (check the two values)"
say "Dry run (builds nothing remote)"
( cd "$D" && WR deploy --dry-run --outdir "$D/out" -c "$D/wrangler.jsonc" >"$RUN/dry-run.log" 2>&1 ) || { redact <"$RUN/dry-run.log" | tail -20; die "dry run failed"; }
cmp -s "$D/out/index.mjs" "$RUN/worker.bundle.mjs" || die "wrangler would upload different bytes than the verified bundle"
grep -q "Read $ASSET_COUNT files" "$RUN/dry-run.log" || die "asset count is not $ASSET_COUNT"
for b in "env.DB (tentaship-commerce-db-staging)" "env.MEDIA (tentaship-commerce-media-staging)" "env.ASSETS" TCDC_ENVIRONMENT TCDC_RUNTIME TCDC_EXPIRY_ENABLED TCDC_STAGING_HOST TCDC_ACCESS_ISSUER TCDC_NAMESPACE TCDC_ACCESS_AUD; do grep -qF "$b" "$RUN/dry-run.log" || die "binding/variable missing from dry run: $b"; done
redact <"$RUN/dry-run.log" >"$RUN/dry-run.redacted.log"; rm -f "$RUN/dry-run.log"
ok "uploads the verified bundle unchanged; $ASSET_COUNT assets; 3 bindings + 7 variables"
confirm "Deploy to Worker $WORKER ($HOST)? Version $BASELINE_VERSION is replaced; rollback only forward-fix (runbook section B)." DEPLOY
say "Deploy"
( cd "$D" && WR deploy -c "$D/wrangler.jsonc" --message "TCDC-FINAL source ${SOURCE_COMMIT:0:7}" ) >"$RUN/deploy.log" 2>&1 || { redact <"$RUN/deploy.log" | tail -25; die "deploy FAILED. DB is at 0042 (additive; the previous Worker still works); follow runbook section B (do not roll back to a pre-0036 version)."; }
NEW=$(grep -oE 'Current Version ID: [0-9a-f-]{36}' "$RUN/deploy.log" | awk '{print $4}' | tail -1)
redact <"$RUN/deploy.log" >"$RUN/deploy.redacted.log"; rm -f "$RUN/deploy.log" "$D/wrangler.jsonc"
 [ -n "$NEW" ] || die "could not read the new version id from deploy output; run: npx wrangler deployments list --name $WORKER"
echo "$NEW" >"$RUN/NEW_VERSION.txt"; ok "new version $NEW"
WR versions view "$NEW" --name "$WORKER" --json 2>>"$RUN/wrangler.err" | redact >"$RUN/new-version.redacted.json"
node -e 'const fs=require("fs");const names=f=>{const t=fs.readFileSync(f,"utf8");return new Set([...t.matchAll(/"(?:name|binding)":\s*"([A-Za-z_]+)"/g)].map(x=>x[1]))};const a=names(process.argv[1]),b=names(process.argv[2]);const miss=[...a].filter(x=>!b.has(x));console.log(miss.length?"REVIEW: names present before but not after: "+miss.join(", "):"binding/variable/secret names: nothing lost")' "$RUN/baseline-version.redacted.json" "$RUN/new-version.redacted.json"
WR secret list --name "$WORKER" 2>>"$RUN/wrangler.err" | grep -E 'TCDC_MFA_CUSTODY|TCDC_STAGING_ACCESS_EMAILS' | sed 's/^/   secret present: /' || die "expected secret names not found"
touch "$RUN/deploy.done"; say "FINAL DEPLOYED. Now run 04_verify.sh"
