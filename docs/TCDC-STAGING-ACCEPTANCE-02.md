# TCDC-STAGING-ACCEPTANCE-02 — Release execution preparation

Status: PREPARED. No deployment, remote migration, administrator provisioning, Access/DNS change or credential action occurred. Production NO-GO. Feature development frozen.

## 1. Source and release evidence
- PR #83 merged by the Owner 2026-12-24T14:56:56Z as `e8a548741ae2a612c20c0b15f54e99a0f015f230`; tree identical to the reviewed head `fd236e0` (12/12 hosted checks green on that head). Hosted checks on the merge commit itself must be green before the deploy workflow is run (it enforces this).
- Package built from the merge commit with `scripts/staging_package.py`, twice, byte-identical; `scripts/verify_release_package.py` PASS: 43 migrations, 31 served assets.
  - Worker bundle sha256 `a8454eab…8334` (SUPERSEDED by ACCEPTANCE-04: it depended on the build directory; the pin is now `65c4192c36dc…88dd`)
  - Source zip `TCDC-e8a5487-cumulative-source.zip` sha256 `d0bffabfa270b162a89093e760ae711cf36022a6c05a5f8c231e74bb39b88ab3`; manifest sha256 `c57536bad31ae38ec14db5ed05fd17b550b0d119f19dd57ced831a51c137a141`
  - The earlier bundle hash `686f3930…4695` is obsolete (it predates the live-limit and workflow fixes) and a test now rejects it as a pin.
- Pins-only change: `scripts/staging-exec-final/RELEASE.pin` `SOURCE_COMMIT` and `BUNDLE_SHA256` only. The bundle is built from the source commit, so the pins commit does not alter it (no circular dependency).

## 2. GitHub Environment configuration (Owner; never paste values in chat)
Replace nothing below with values here; enter them only in GitHub's secret form.
1. Create the Environment: https://github.com/katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE/settings/environments/new — name exactly `staging`.
2. In that Environment: Required reviewers = Owner; Deployment branches = Selected branches → `main`; leave "Allow administrators to bypass" off.
3. Environment secrets (names exactly): `CLOUDFLARE_API_TOKEN`, `TCDC_NAMESPACE`, `TCDC_ACCESS_AUD`.
4. Environment variable: `STAGING_BASELINE_VERSION_PREFIX` = first 8 characters of the live staging Worker version (currently `82cf3c08`; confirm in the Cloudflare dashboard before the run).
5. Token: create a NEW account-owned token at https://dash.cloudflare.com/profile/api-tokens (or the account's API Tokens page), scoped to the INFINICUS LLC account only, expiry ≤ 30 days. Minimum permissions: Workers Scripts: Edit; D1: Edit; Workers R2 Storage: Edit; Account Settings: Read. No zone, DNS, Access, KV, Pages or other-account permission. Delete it after the run.
6. Repository Actions must be enabled: https://github.com/katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE/settings/actions

## 3. Verify-only guarantee
`run.sh` runs `30_migrate.sh`, `40_deploy.sh`, `50_accept.sh` only when `MODE=deploy`. `10_preflight.sh`, `20_backup.sh` and `common.sh` contain no `--file`, `deploy`, `d1 create/delete/migrations`, `secret` or `r2` calls, and every SQL they send is `SELECT`/`PRAGMA foreign_key_check` (enforced by `tests/test_staging_deploy_workflow.py`). Verify-only therefore reads: account identity, D1 ledger, a D1 export (backup), deployment list. It cannot migrate or deploy. Typed confirmation is required only for deploy mode.

## 4. Run order (Owner-triggered, Actions → *Staging deploy* → Run workflow from `main`)
1. Merge the pins-only PR (P). Wait for CI green.
2. Run with `mode=verify-only`, `source_commit=e8a548741ae2a612c20c0b15f54e99a0f015f230`. Expect: authorize job passes (ancestor + green CI on release and pins commits), bundle equals pin, ledger at exactly 41 receipts, backup verified, evidence artifact uploaded.
3. Review evidence. Only then run `mode=deploy` with the typed confirmation `DEPLOY TO STAGING`: backup → apply 0042, then 0043 (receipts 41→43, previous 41 preserved, hashes checked against the pins) → deploy Worker → synthetic acceptance. Forward-fix only afterwards; never promote a pre-0037 Worker.
4. Update `STAGING_BASELINE_VERSION_PREFIX` to the new version's first 8 characters.
Fallback: `scripts/staging-exec-final/` in Git Bash, same pins, same order; only if Actions is unavailable.

## 5. Administrator activation and mobile acceptance
After deploy: `docs/TCDC-FINAL-R01F-ADMIN-READINESS.md` (Owner-run `admin.sh`; holder sets own password and authenticator on `/platform`; authorize after activation; no default password). Rotate the exposed merchant password first (`docs/TCDC-STAGING-ACCEPTANCE-01.md` §13). Mobile and institutional checklist: `docs/TCDC-STAGING-ACCEPTANCE-01.md` §15.
