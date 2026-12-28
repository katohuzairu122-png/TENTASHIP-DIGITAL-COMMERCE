#!/usr/bin/env bash
# Builds and VERIFIES everything the deployment needs BEFORE any remote database change (also in verify-only): the two live values, the reviewed Wrangler
# config, the exact asset directory, the byte-equal bundle, the expected bindings and variables (offline dry run), and the names of the Worker's existing
# secrets, which a deployment must not change. Contacts Cloudflare only to LIST secret names (read-only). The generated config holds the live values and is
# removed when the run ends; it never reaches the evidence.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
if [ "$RUNTIME_MODE" = public-production-v1 ]; then
  [ "${TCDC_RESEND_EMAIL_ENABLED:-}" = true ] || die "public R02 release requires TCDC_RESEND_EMAIL_ENABLED=true in the protected production Environment"
fi
# TCDC_ACCESS_ISSUER is the non-secret https://<team>.cloudflareaccess.com origin of the production Access application.
: "${BUNDLE_FILE:?}" "${TCDC_NAMESPACE:?}"
case "$RUNTIME_MODE" in public-production-v1) ;; restricted-production-v1) : "${TCDC_ACCESS_AUD:?}" "${TCDC_ACCESS_ISSUER:?}";; *) die "the production contract names an unapproved runtime ($RUNTIME_MODE)";; esac
say "Deployment inputs"
if [ "${TCDC_PILOT_EMAIL_ENABLED:-}" = true ]; then [ -f "$RUN_DIR/pilot-email-verified" ] || die "pilot email destinations were not verified"; fi
node "$HELP/check_inputs.mjs" >"$RUN_DIR/inputs.txt" 2>&1 || { redact <"$RUN_DIR/inputs.txt" | tee -a "$RUN_DIR/failure.redacted.log" >&2; die "TCDC_NAMESPACE or TCDC_ACCESS_AUD is not in the required format (see above; the values are never printed)"; }
redact <"$RUN_DIR/inputs.txt" | while read -r l; do ok "$l"; done
for n in $TRIM_NOTES; do ok "NOTE: ${n%%:*} had ${n##*:} leading/trailing whitespace character(s) (a pasted artefact in the saved secret); trimmed for this run, fix the saved secret"; done
D="$RUN_DIR/deploy"; rm -rf "$D" "$RUN_DIR/deploy.ready"
export ASSET_COUNT; gen_out=$(node "$HERE/gen_config.mjs" "$SRC_DIR" "$D" "$BUNDLE_FILE" 2>&1) || die "config generation failed: $(printf '%s' "$gen_out" | redact | head -c 400)"
chmod 600 "$D/wrangler.jsonc"
( cd "$D" && WR deploy --dry-run --outdir "$D/out" -c "$D/wrangler.jsonc" >"$RUN_DIR/dry-run.log" 2>&1 ) || { redact <"$RUN_DIR/dry-run.log" | tail -15; die "dry run failed"; }
cmp -s "$D/out/index.mjs" "$BUNDLE_FILE" || die "Wrangler would upload bytes different from the verified bundle"
grep -q "Read $ASSET_COUNT files" "$RUN_DIR/dry-run.log" || die "asset count is not $ASSET_COUNT"
for b in "env.DB (tentaship-commerce-db-production)" "env.MEDIA (tentaship-commerce-media-production)" env.ASSETS TCDC_ENVIRONMENT TCDC_RUNTIME TCDC_EXPIRY_ENABLED TCDC_PUBLIC_HOST TCDC_NAMESPACE; do grep -qF "$b" "$RUN_DIR/dry-run.log" || die "binding or variable missing from the dry run: $b"; done
if [ "$RUNTIME_MODE" = restricted-production-v1 ]; then for b in TCDC_ACCESS_ISSUER TCDC_ACCESS_AUD; do grep -qF "$b" "$RUN_DIR/dry-run.log" || die "binding or variable missing from the dry run: $b"; done
else for b in TCDC_ACCESS_ISSUER TCDC_ACCESS_AUD; do ! grep -qF "$b" "$RUN_DIR/dry-run.log" || die "public runtime must not carry the Access variable $b"; done; fi
if [ "${TCDC_PILOT_EMAIL_ENABLED:-}" = true ]; then
  for b in env.EMAIL TCDC_EMAIL_MODE TCDC_PILOT_EMAIL_RECIPIENTS; do grep -qF "$b" "$RUN_DIR/dry-run.log" || die "pilot email binding missing in dry run"; done
fi
if [ "${TCDC_RESEND_EMAIL_ENABLED:-}" = true ]; then
  for b in TCDC_EMAIL_MODE TCDC_EMAIL_FROM TCDC_PUBLIC_ORIGIN; do grep -qF "$b" "$RUN_DIR/dry-run.log" || die "resend variable $b missing in the dry run"; done
  ! grep -qF "env.EMAIL" "$RUN_DIR/dry-run.log" || die "resend must not be combined with the Cloudflare email binding"
fi
redact <"$RUN_DIR/dry-run.log" >"$RUN_DIR/dry-run.redacted.log"; rm -f "$RUN_DIR/dry-run.log"; ok "dry run uploads the verified bundle unchanged with $ASSET_COUNT assets and the expected bindings"
# Existing Worker secrets (names only) must be identical after deployment.
sc=0; WR secret list --name "$WORKER" --format json >"$RUN_DIR/secrets.out" 2>>"$RUN_DIR/wrangler.err" || sc=$?
if [ "$sc" != 0 ]; then D1_OUT="$RUN_DIR/secrets.out" q_fail "wrangler secret list exited with status $sc" "secret list" || true; die "could not list the Worker's existing secrets (read access to the Worker is required)"; fi
node "$HELP/d1json.mjs" "$RUN_DIR/secrets.out" secretnames >"$RUN_DIR/SECRET_NAMES" 2>"$D1_ERR" || { D1_OUT="$RUN_DIR/secrets.out" q_fail "$(cat "$D1_ERR")" "secret list" || true; die "the Worker secret list is unusable"; }
if [ "${TCDC_RESEND_EMAIL_ENABLED:-}" = true ]; then
  # Fail closed: the provider is only enabled when the Worker already holds its own API key (names only; values are never read).
  case " $(cat "$RUN_DIR/SECRET_NAMES") " in *" TCDC_RESEND_API_KEY "*) ok "resend: TCDC_RESEND_API_KEY exists on the Worker (name only)";; *) die "resend is enabled but the Worker has no TCDC_RESEND_API_KEY secret; the Owner must add it first";; esac
fi
ok "existing Worker secrets recorded by name: $(wc -w <"$RUN_DIR/SECRET_NAMES" | tr -d ' ') (values are never read)"; touch "$RUN_DIR/deploy.ready"
