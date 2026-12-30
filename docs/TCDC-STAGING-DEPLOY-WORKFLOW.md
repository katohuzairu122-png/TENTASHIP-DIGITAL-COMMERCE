# TCDC-FINAL-R01E — Owner-authorized staging deployment workflow

Status: IMPLEMENTED — VALIDATION PENDING on GitHub-hosted runners. **Never executed against Cloudflare.** Production is not reachable from it.

## What it is
`.github/workflows/staging-deploy.yml` (manual `workflow_dispatch` only) plus `scripts/staging-deploy/` (non-interactive steps). It replaces typed
Git Bash prompts with GitHub's Environment approval, and keeps `scripts/staging-exec-final/` as the emergency fallback (also updated for 0042 → 0043).

## Gates, in order (the run stops at the first failure)
1. **authorize job** — runs only from the default branch; `source_commit` is a full 40-hex SHA; `deploy` needs the exact text `DEPLOY TO STAGING`;
   the commit must be an ancestor of the default branch; the commit must be the current tip of the default branch; hosted CI must be completed and green on it.
2. **`staging` Environment approval** — required reviewers (Owner) before the deploy job receives any secret.
3. After approval, the run stops if the default branch has moved. Secrets present (values masked, never printed). No pins-only pull request is needed: the run takes
   the commit and bundle hash from itself, and the asset count and migration hashes from the reviewed `RELEASE.pin`.
4. Package built twice from the commit; byte-identical Worker bundle required; `verify_release_package.py`; `sha256sum -c SHA256SUMS`.
5. **Preflight (read-only)**: bundle hash = pin; 0042/0043 bytes = pins; Cloudflare account = INFINICUS; live ledger is exactly 41 (before) or 43 (already
   migrated) receipts, every receipt hash equals source bytes, 0 foreign-key violations; live Worker version starts with `STAGING_BASELINE_VERSION_PREFIX`;
   protected counts recorded (profiles, MFA factors).
6. **Backup**: Time Travel bookmark recorded; D1 export; export is loaded into an empty SQLite, `integrity_check` must be `ok` and every table's row count must equal
   the remote counts taken at export time. Only then may a migration run.
7. **Migrate** (deploy mode): 0042 then 0043; each file + its receipt as ONE import, receipt last; hash and FK checks after each; stop on any failure; never retry;
   final check: 43 receipts equal source bytes, expected objects present, every enrolled profile has a free-onboarding grant.
8. **Deploy**: config generated without `routes`, `workers_dev` / previews off; dry run must upload the verified bundle byte-for-byte with 31 assets and expected bindings; config deleted afterwards.
9. **Accept**: live version = deployed version; receipts 43; FK clean; profile and MFA-factor counts unchanged; unauthenticated requests to the staging host must not return 200 (Cloudflare Access).
10. **Evidence artifact** (always): redacted log, backup *checksum* (the export itself is never uploaded), receipts, versions. No secrets.

`verify-only` performs steps 1–6 and makes **no remote change**. `concurrency: tcdc-staging-deploy` (no cancel) prevents two runs at once.

## Owner configuration (one-time, in GitHub → Settings; nothing is done by the agent)
1. Environments → **New environment `staging`**: add yourself as *Required reviewer*; restrict deployment branches to `main`.
2. Environment **secrets**: `CLOUDFLARE_API_TOKEN` (least privilege: Workers Scripts Edit, D1 Edit, R2 Read/Edit and Account Settings Read, scoped to the INFINICUS staging resources only — create a *new* token; never reuse one pasted in chat), `TCDC_NAMESPACE`, `TCDC_ACCESS_AUD`.
3. Environment **variable** `STAGING_BASELINE_VERSION_PREFIX` = first 8 characters of the live Worker version (currently `82cf3c08`).
4. Merge the reviewed change into `main` and wait for hosted CI. `RELEASE.pin` needs a change only when a migration or the asset count changes
   (its `SOURCE_COMMIT` and `BUNDLE_SHA256` are used only by the manual fallback scripts).
5. Actions → *TCDC staging deploy* → Run workflow on `main`: first `verify-only`, review the evidence, then `deploy` with the typed confirmation.

## Recovery and rollback (MFA-safe)
- Failure before the migration step: nothing changed. Failure during migration: the failed file's receipt is absent (single import); the Worker was **not** deployed and the previous Worker still works with the additive schema. The Time Travel bookmark is in the evidence; any restore is an Owner decision.
- Failure after deployment: **forward-fix only**. Never promote a Worker older than migration 0037 once any MFA factor exists (it would bypass MFA). Re-running `deploy` after success applies nothing.

## Tested offline (no Cloudflare)
`tests/test_staging_deploy_workflow.py` (16 tests): workflow shape (manual only, Environment, concurrency, least permissions, no secret echo, evidence excludes the database export), pins, script syntax, and a fake-Wrangler pipeline over a local SQLite staging copy: verify-only changes nothing; full run applies 0042 → 0043 once and accepts; idempotent re-run; tampered bundle / UNSET pin / wrong baseline / wrong account / receipt drift / corrupt backup / migration failure each stop before any harm and never deploy.

## Not verified
Real Wrangler output formats beyond those already exercised by the Owner's earlier staging runs; GitHub Environment gating (configuration is the Owner's); the live `unauthenticated != 200` probe. Production remains NO-GO.

## CI prerequisite gate and the self-check deadlock (TCDC-STAGING-ACCEPTANCE-03)
Root cause: the authorize job required every check run on both the release commit and the commit the workflow executes from to be completed and green. A manually dispatched run attaches its own jobs (`authorize-and-verify-source`, `staging-*`) to the run commit, so the gate saw its own unfinished job and could never pass (exit 1).
Correction: `scripts/staging-deploy/ci_gate.mjs` (loaded from the default branch). It excludes ONLY check runs whose job belongs to a run of `.github/workflows/staging-deploy.yml` (matched by workflow path and by the run id in `details_url`, never by name). It then requires ten explicit checks (Local acceptance 3.11 and 3.13, browser, escrow ubuntu and windows, atomic-probe, d1-runtime, runtime, container, release-package) to be present and `success`, and every other check present to be completed and success/skipped/neutral. Missing, failed, cancelled, timed-out, queued, in-progress, truncated (>100) or unidentifiable evidence fails closed. Owner approval, main-only, pins, checksums and verify-only protections are unchanged. Offline tests: `CiGateDeadlock` in `tests/test_staging_deploy_workflow.py`.

## Hosted verify-only failures and their causes (TCDC-STAGING-ACCEPTANCE-04)
Run #1 (`088f363`): the gate counted its own unfinished job (fixed by PR #86, see above).
Run #2 (`0feb907`): the corrected gate worked. It reported release commit `e8a5487` green and refused because the run commit, `main` right after the PR #86 merge, still had its `browser` job running (that job takes about 12 minutes; the run started six minutes after the merge). This was correct fail-closed behaviour with an unhelpful message (only `Process completed with exit code 1`).
Latent defect found while auditing the later stages: the Worker bundle recorded the bundled dependency's path relative to the build directory, so the bundle hash depended on where the build ran. The hash pinned from a developer machine (`a8454eab…`) could never equal the hosted build (`aceeeacb…`), so verify-only would have stopped at "Pinned bundle" next. The only difference between the two bundles is the text of one module id and its comment. `scripts/staging_package.py` now copies the one bundled dependency into the clean checkout, so the recorded path is `node_modules/qrcode-generator/…` everywhere; the same source now gives the same hash on any machine (`65c4192c36dc…88dd` for `e8a5487`, identical from two output depths, tested). `RELEASE.pin` was re-pinned to it.
Diagnostics: the gate prints `[PENDING]`, `[FAILED]`, `[MISSING]` or `[EVIDENCE]` with the commit role, the check names and the next action, plus a GitHub `::error` annotation. Only PENDING is waited on (30 s polls, 25 minutes maximum); failed, missing, cancelled or unreadable evidence fails at once. GitHub API calls name the endpoint and likely cause; unexpected failures in the deploy scripts print the failing script, line and the redacted tail of the Wrangler messages (also saved as `failure.redacted.log` in the evidence artifact), and `die` no longer hides a Wrangler failure behind a generic message.

## Verify-only run #3 (TCDC-STAGING-PIPELINE-R04)
Source authorization, packaging, identity, ledger (41 receipts), live version `82cf3c08…`, protected counts (3 profiles, 2 MFA factors) and the Time Travel bookmark all passed. The run stopped at the backup count step.
Root cause (verified against the staging D1 with read-only queries): `20_backup.sh` counted every table with ONE `UNION ALL` statement of 119 terms. D1 rejects a compound SELECT with more than 5 terms (`too many terms in compound SELECT`, code 7500: 5 terms succeed, 10 fail). With `wrangler d1 execute --json` the error object is printed on STDOUT, stderr stays empty and the exit status is 1, so the evidence showed an empty "last Wrangler messages" and a downstream `JSON.parse` failure.
Corrections: all D1 reads go through `q`/`qrows`/`qfield`/`qcolumn` (common.sh): stdout to a file, status checked first, then the strict parser `d1json.mjs` (compact, multi-line and banner-prefixed JSON accepted; empty, malformed, error-object, `success:false` and missing-results responses rejected with one redacted line and Wrangler's own stdout/stderr tail). Nothing downstream runs after a failed query. Counts are read in chunks of 5 and merged with an exact-coverage check. `verify_backup.py` now also requires the export to hold exactly the counted tables, 41 (before) or 43 (after) migration receipts, and the preflight's profile and MFA-factor counts. Audit also fixed masked failures in `50_accept.sh` and a misleading `whoami` failure message; `live_version` and the Time Travel bookmark use the same file-based parser.
Tests: the fake Wrangler enforces the 5-term limit and reproduces the hosted failure shape; the previous scripts fail 16 of 19 pipeline tests against it.

## Verify-only run #4 (TCDC-STAGING-PIPELINE-R05)
The release commit passed. The run commit `345a558` was refused because a manually started `portable-windows` run (workflow `ipt03g-windows.yml`, dispatched at 19:21, cancelled after 10 seconds) was attached to it. That workflow only runs on pull requests, so main had no earlier run of it. The gate treated the old cancelled attempt as a verdict. Now the NEWEST check run per workflow file and check name decides (a re-run or re-dispatch supersedes an older attempt, a newer failure still wins, required checks must still be `success`, and two workflows with the same check name cannot mask each other). A cancelled attempt with no newer run still blocks: re-run the workflow, then start verify-only again.

## Deploy run #6: partial success and forward recovery (TCDC-STAGING-PIPELINE-R06)
Run #6 (`mode=deploy`, source `e8a5487`) verified the pins, identity, ledger (41), live version, 3 profiles, 2 MFA factors, the Time Travel bookmark and the backup (119 tables, 185 rows), applied 0042 and 0043 (receipts 43, all equal to source bytes, foreign keys clean, every profile granted) and then stopped at configuration generation (`usage/format error: need dirs, bundle, TCDC_NAMESPACE (32 hex), TCDC_ACCESS_AUD`). The Worker was not deployed. A read-only query of the staging database confirmed 43 receipts, last `0043_free_onboarding.sql`, 3 profiles, 2 MFA factors, 3 grants, 0 profiles without a grant.
Cause: configuration generation ran AFTER the migrations, and one of the two live values failed its strict format (32 lowercase hex namespace; 16 to 128 character audience from `A-Za-z0-9._-`). Verified: the workflow maps each secret to its own variable, both secrets are non-empty (the earlier step passed), and the other arguments (source, output directory, bundle) were present. The log cannot say which value was malformed because the generator printed no detail and Actions masks the values. Typical cause is a saved secret with a pasted newline, space or quote. Fix the saved secret if the new check names it; no value is ever printed.
Corrections: `check_inputs.mjs` validates both values first (also in the first Environment step, before anything is built or contacted) and reports length and character classes only. Leading/trailing whitespace is trimmed and reported as a NOTE; everything else must match the strict format. `15_prepare.sh` now generates the config, runs the offline dry run (byte-equal bundle, asset count, bindings, variables) and records the Worker's existing secret NAMES before the backup and before any migration, in both modes; `40_deploy.sh` only deploys what was verified, and the generated config is removed when the run ends. After deployment the secret names must be unchanged. `redact` also handles multi-line values.
Forward recovery (ledger already at 43): migrations are never applied again (the ledger state is `after`; any other count, such as 42, is refused). Because the pre-migration counts cannot be read again, the run requires the Owner to state them (`expected_profiles`, `expected_mfa`) and they must equal the live counts; every profile must already have its grant. Inputs for the staging state recorded in run #6: `source_commit=e8a548741ae2a612c20c0b15f54e99a0f015f230`, `expected_profiles=3`, `expected_mfa=2`. Run `mode=verify-only` first with these inputs (no remote change; it now exercises the whole deployment preparation); then `mode=deploy` with the typed confirmation.
Compatibility (offline, `tests/test_staging_migration_compat.py`): 0042 and 0043 only add objects; existing rows and columns are preserved, every existing profile is granted, and the insert, update and delete statement shapes the previous Worker uses still behave. The previous Worker is not otherwise exercised against the migrated database; the hosted acceptance run after deployment remains the proof.

## Verify-only run #8 and the truncated-value redaction gap (TCDC-STAGING-PIPELINE-R07)
Run #7 stopped at the early input check (namespace had 31 characters, one dropped when saved); after the Owner re-saved it, run #8 (`verify-only`, source `e8a5487`) passed: pins equal, ledger at 43 receipts equal to source, 3 profiles and 2 MFA factors preserved, every profile granted, configuration generated and validated before any remote step, offline dry run uploads the verified bundle unchanged with 31 assets and the expected bindings, existing Worker secrets recorded by name (2), Time Travel bookmark recorded, backup verified (123 tables, 192 rows). Nothing remote was changed.
Finding: wrangler prints long variable values truncated (first characters plus `...`). The exact-value redaction did not match the truncated text, so the dry-run log in the evidence artifact contained roughly the first 40 characters of the Access audience tag. The GitHub console log did not contain it. The tag is not a credential (it is carried in every Access token) but it must not be in artifacts. `redact` now also removes any run that starts with the first 12 characters of a secret value; regression test added with a fake wrangler that truncates values. Delete the evidence artifact of run #8 if you want it gone.

## TCDC-STAGING-BASELINE-AUTO-01 — Automatic staging Worker baseline (2026-12-26)

**Development status: IMPLEMENTED — VALIDATION PENDING. This change does not deploy or migrate.** This section supersedes the historical one-time owner configuration step requiring `STAGING_BASELINE_VERSION_PREFIX`; other historical run records above are retained for audit.

### What changed
- The protected manual workflow no longer reads or requires `vars.STAGING_BASELINE_VERSION_PREFIX`. Owners do not need to rotate an environment variable when the staging Worker version changes.
- **After the existing fixed-account, pinned bundle, migration receipt and foreign-key checks**, the preflight reads the current, authenticated `tentaship-commerce-staging` live deployment through Wrangler. It validates the full UUID and writes it to the private `RUN_DIR/BASELINE_VERSION` snapshot.
- Immediately **before migration**, the pipeline re-reads the current version and refuses any drift from that snapshot. The existing `40_deploy.sh` check also compares the complete live Worker version with the snapshot immediately before publishing.
- The GitHub workflow's existing `concurrency: tcdc-staging-deploy` and Owner-approved protected `staging` Environment remain unchanged. A deployment still requires an exact pinned source commit, passed CI, explicit typed confirmation, verified backup, protected counts, migration ledger integrity, and post-deploy acceptance.

### Important distinction: discovery is not authorization
A live Worker version read from Cloudflare is *observed state*, not a claim that any arbitrary Worker is approved. An out-of-band Worker change **before** the snapshot can only be detected by comparing it to an independent deployment provenance record; automatic discovery alone does not do that. As a result, the existing environment approval, Cloudflare account and fixed Worker identity, approved source pins, database/backup checks, and audit review are mandatory. An out-of-band drift **after** the snapshot blocks migration or deployment. No unattended or automatic deployments are enabled.

### Owner operating procedure
1. Preserve the `staging` required-reviewer and branch restrictions.
2. Merge this change only after the offline tests and hosted CI pass; do not merge it as part of a staging deployment.
3. The old environment variable may remain configured but is ignored. It can be removed later as a separate settings cleanup.
4. Before any *new release*, update release pins and migration plans through their own approved workflow. This block does not extend the currently pinned 0044–0046 release to future migrations.
5. Start the manual `verify-only` workflow first, inspect version and evidence, then separately approve `deploy` when appropriate.

**No production changes authorized.** Existing database/Worker recovery policy remains forward-fix only when MFA factors exist.
