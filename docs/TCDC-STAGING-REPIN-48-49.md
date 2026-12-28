# Staging pipeline re-pin: migrations 0048 and 0049 (prepared, not executed)

Scope: the staging pipeline (`scripts/staging-deploy`, `scripts/staging-exec-final/RELEASE.pin`, `.github/workflows/staging-deploy.yml`, `scripts/verify_release_package.py`) now moves staging D1 to **49 receipts**. Production pipeline and production data are unchanged (production keeps 0048/0049 as source-only; lifecycle: staging migration, staging acceptance, Owner approval, then production).

## What changed
| Item | Before | After |
|---|---|---|
| Final ledger | 47 | **49** (`0048_promotions.sql`, `0049_email_delivery.sql` added to the ordered list) |
| Accepted starting ledgers | 43, 46, 47 | 43; **46, 47 or 48** (partial: only missing files are applied, existing receipts verified against pins and never replayed); 49 = already migrated |
| Pins | 0044–0047 | + `MIGRATION_0048_SHA256`, `MIGRATION_0049_SHA256` (equal to the migration bytes; verified by `verify_release_package.py` and tests) |
| Post-migration object check | 13 objects | 18 (adds `promotions`, `promotion_media`, `promotion_events`, `email_delivery_outcomes`, `account_email_changes`) |
| Backup verification | exact 43/46/47 | 43, 49, or any partial 46–48 ledger recorded at preflight |

Staging today is at 47 receipts, so a deploy applies exactly 0048 then 0049 after a verified backup, with protected profile and MFA counts unchanged.

## Still to do before any run (Owner-gated)
1. Merge PR #130 after hosted CI is green (the branch contains these changes).
2. Pins-only change: set `SOURCE_COMMIT` and `BUNDLE_SHA256` in `scripts/staging-exec-final/RELEASE.pin` from the merge commit's hosted package run (they still name `537cb6e`; the workflow refuses any other commit).
3. Owner dispatches `staging-deploy.yml` (verify-only first, then deploy) through its protected Environment; add the approved test address to the staging Access allow-list.
4. Acceptance: `docs/TCDC-EMAIL-01-R01.md`.

## Not covered
- The Git Bash fallback (`scripts/staging-exec-final/0*.sh`) still supports 43 → 47 only; use the protected workflow for 0048/0049.
- Promotions code (PR #129) is independent; 0048 only adds empty tables.
- Rollback is forward-fix only (an MFA factor already exists); never re-promote an older Worker.
- Production re-pin is a separate, later step.

## Evidence (local)
`tests.test_staging_deploy_workflow` 90 tests OK (full 43→49 deploy, 46→49 and new 47→49 forward recovery, idempotent re-run, failure and concurrency cases); release package built from the branch head and verified (`49 migrations, 33 served assets`). Hosted CI: not yet run.
