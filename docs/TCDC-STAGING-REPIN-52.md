# Staging pipeline re-pin: migration 0052 (proposal; source prepared, NOT executed)

Scope: **staging only**. The production pipeline is unchanged (pinned to 0001–0049; a package that carries 0050 or later is refused). Nothing here has been run against Cloudflare. Running it needs the Owner to dispatch the protected `staging-deploy.yml` from the tip of `main` after hosted CI is green.

## What changes in source
| Item | Before | After |
|---|---|---|
| Final ledger | 51 | **52** |
| Accepted starting ledgers | 43; 46–50; 51 | 43; **46–51**; 52 (already migrated). Only missing files are applied; existing receipts are verified against the pins and never replayed |
| Pin | 0044–0051 | + `MIGRATION_0052_SHA256=e34fc34c…c3705` (equals the bytes of `migrations/0052_followers_brand.sql`; enforced by `verify_release_package.py` and tests) |
| Post-migration object check | 34 objects | 37 (adds `business_followers`, `business_followers_limit`, `business_followers_immutable`; `product_media_guarded_delete` is replaced under the same name) |
| Backup verification | 43 / 46–50 / 51 | 43 / 46–51 / 52 |
| `verify_release_package.py` | `SOURCE_ONLY=['0052…']` | `SOURCE_ONLY=[]` |

Files: `.github/workflows/staging-deploy.yml`, `scripts/staging-deploy/{common.sh,10_preflight.sh,30_migrate.sh,verify_backup.py}`, `scripts/staging-exec-final/RELEASE.pin`, `scripts/verify_release_package.py`, `tests/test_staging_deploy_workflow.py`.

## What 0052 does (for the reviewer)
1. `business_followers(business_id, key_hash, created_at)`: anonymous, opt-in. A row is the SHA-256 of a random browser key; no name, contact, IP or account. A trigger caps a business at 100,000 rows; a second trigger forbids updates. Rows are removed only by the holder of the same key.
2. Replaces the image delete guard `product_media_guarded_delete` with one that also protects images named by a **draft** storefront design (logo/cover reuse the immutable image store). The change only makes deletion stricter.

Additive: older Workers ignore the new table; the replaced trigger only refuses more deletions. No column is altered, no data is copied.

## Verification the pipeline performs (already in the scripts; this re-pin only extends the pins)
1. **Preflight (read-only)**: live ledger must be 43, 46–51 or 52 and every existing receipt must equal the pinned hash (a partial or tampered ledger stops the run); `PRAGMA foreign_key_check` must be empty; the protected counts (profiles, MFA factors, users) are recorded as floors.
2. **Backup before any change**: `20_backup.sh` exports D1, `verify_backup.py` loads it into an empty SQLite, requires `integrity_check = ok`, exact table coverage, and the recorded receipt/profile/MFA counts; a checksum is recorded. A failed backup stops the run before 0052.
3. **Migrate**: only missing files; each is imported with its receipt as the last statement, so a receipt exists only if every statement succeeded; `PRAGMA foreign_key_check` after each file; the 37 expected objects must exist; every enrolled profile must still have its free-onboarding grant.
4. **Accept**: receipts equal source bytes (52), foreign keys clean, **accounts, businesses, profiles and MFA factors not decreased**, Worker version/secrets unchanged except the new version, bounded polling for the new live version (a third version is drift and stops).

Local evidence: `tests/test_staging_deploy_workflow.py` gains a 51 → 52 forward-recovery case that asserts one file applied (`0052`), 2 users / 3 profiles / 2 MFA factors preserved, `business_followers` empty and `foreign_key_check` clean, plus updated 50/49/47/46/43 cases.

## Recovery procedure
* **Before 0052 is applied** (preflight or backup fails): nothing has changed; fix the cause and re-dispatch. Verify-only mode performs preflight and the verified backup with no remote change.
* **Migration statement fails**: the receipt is the last statement of the file, so a failed file leaves no receipt; the run stops and never deploys. Re-dispatch applies only the missing file. Because 0052 is additive and small, a partial application cannot corrupt existing tables.
* **After deployment, a defect is found**: **forward-fix only**. Never re-promote a Worker older than 0037 (MFA bypass). A Worker built before 0052 keeps working against the 0052 schema (it ignores the new table; the stricter delete guard only refuses more deletions), so redeploying the previous reviewed Worker build is safe for data, but the proper fix is a forward change.
* **Follower data**: the table can be emptied by the operator without affecting any other record; it holds no contact data. No purge is authorized by this re-pin (see the retention decision in `docs/TCDC-BUSINESS-LINK-R02-HARDENING.md`).
* **Restore**: the verified backup is a D1 SQL export held as a workflow artifact by the protected run; a restore is an Owner-operated offline procedure (existing `recover`/backup rehearsal), never an automatic step.

## Owner-gated steps (nothing below has happened)
1. Review and merge this PR after hosted CI is green on the exact head.
2. Dispatch `staging-deploy.yml` (verify-only first, then deploy) through its protected Environment.
3. After deploy: confirm 52 receipts, the 37 objects, profile/MFA floors, and run the R02 staging checklist (follow/unfollow on a synthetic business, table-code ordering with synthetic data only).
4. The production re-pin is a separate, later step and needs staging acceptance first.
