# TCDC production deployment workflow (prepared, DISABLED)

**Update:** [TCDC-PRODUCTION-REPIN-49-R02.md](TCDC-PRODUCTION-REPIN-49-R02.md) supersedes the historical 0047-only ledger, runtime, Environment configuration and release procedure below. Follow the new 0047–0049 procedure and ten mandatory gates; this earlier document is retained for audit history. No production deployment is authorized.

`.github/workflows/production-deploy.yml` mirrors the proven staging workflow with production constants (Worker `tentaship-commerce-production`, D1 `tentaship-commerce-db-production`, R2 `tentaship-commerce-media-production`, host `tentaship.uk`, runtime `restricted-production-v1`). It never runs on push, pull request or schedule.

## Stages
1. **authorize** (no secrets): default branch only, full 40-hex commit reachable from the default branch, hosted CI green on the release commit and the run commit (shared `ci_gate.mjs`, which ignores both deploy workflows' own runs). In deploy mode additionally: repository variable `PRODUCTION_DEPLOY_ENABLED=true`, every gate in `scripts/production-deploy/GATES.json` passed with evidence, and the typed confirmation `DEPLOY TO PRODUCTION`.
2. **deploy job** (Environment `production`, required reviewers): secrets only in the two steps that need them; reproducible double build; package verification (`verify_package.py`: 47 migrations ending in 0047, pins equal bytes, asset count); `10_preflight` (identity, ledger 46/47 equals source bytes, FK clean, single live version at 100 %, protected counts), `15_prepare` (inputs, config, dry run, existing secret names), `20_backup` (Time Travel bookmark + verified export), then only in deploy mode `30_migrate` (0047 with receipt, drift checks), `40_deploy`, `50_accept` (receipts, counters, secrets unchanged, no unauthenticated 200 while restricted, TLS verifies).
3. **verify-only** performs steps 1–2 up to and including the backup and changes nothing remote (tests prove the scripts contain no mutating call).

## Disabled by default (three independent locks)
`RELEASE.pin` has `SOURCE_COMMIT=UNSET` (pipeline refuses), `GATES.json` has every gate `open`, and `PRODUCTION_DEPLOY_ENABLED` is unset. Production Worker must not be rolled back below the MFA baseline; recovery is forward-fix only.

## Owner configuration checklist (exact)
1. GitHub → Settings → Environments → create `production`: required reviewers (the Owner), deployment branch `main` only.
2. Environment **secrets** (production values only; never copy staging values): `CLOUDFLARE_API_TOKEN` (new token scoped to this account's Workers Scripts:Edit, D1:Edit and R2:Edit only for the production resources where the token UI allows resource scoping, plus Account Settings:Read), `TCDC_NAMESPACE` (the 32-hex value already in the production Worker), `TCDC_ACCESS_AUD` (the production Access application audience).
3. Environment **variable**: `TCDC_ACCESS_ISSUER` = `https://<team>.cloudflareaccess.com` (not secret).
4. Run the workflow with `mode=verify-only` and the merged commit to produce evidence. Do not set `PRODUCTION_DEPLOY_ENABLED` yet.
5. Release (separate Owner decision): apply 0047 to **staging** first through the staging pipeline after re-pinning it; fill `scripts/production-deploy/RELEASE.pin` from the merge commit (pins-only change); record each gate's evidence in `GATES.json`; set `PRODUCTION_DEPLOY_ENABLED=true`; run `mode=deploy` with the confirmation text; then set it back to unset.

## Credential rotation (exposed staging password and any shared token)
* Staging institutional/merchant password that was exposed: Owner-run `scripts/staging-exec-admin/admin.sh recover <account>` (resets password and sessions, keeps MFA); the holder sets the new password on `/platform`. Never rotate by editing the database by hand.
* Cloudflare API token: create the new token in the dashboard, replace the Environment secret, run `verify-only` with it, then delete the old token. Do this separately for staging and production.
* `TCDC_MFA_CUSTODY` is **not** rotated by this workflow (offline library operation; rotation needs the documented key-ring procedure and an Owner window).
