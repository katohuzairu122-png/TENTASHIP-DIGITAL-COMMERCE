# Staging pipeline re-pin: migration 0050 (prepared, not executed)

Scope: `scripts/staging-deploy`, `scripts/staging-exec-final/RELEASE.pin`, `.github/workflows/staging-deploy.yml` and `scripts/verify_release_package.py` now move staging D1 to **50 receipts** (adds `0050_r03_profile_notices.sql`). The production pipeline is **unchanged** and still requires exactly 0001–0049; its verifier refuses a 50-migration package (tested).

| Item | Before | After |
|---|---|---|
| Final ledger | 49 | **50** |
| Accepted starting ledgers | 43; 46–48; 49 | 43; **46–49** (only missing files applied, existing receipts verified against pins, never replayed); 50 = already migrated |
| Pins | 0044–0049 | + `MIGRATION_0050_SHA256` (equals the migration bytes; checked by `verify_release_package.py` and tests) |
| Post-migration object check | 18 objects | 24 (adds `business_profile_details`, `catalogue_display_order`, `decision_notices`, `decision_notice_reads`, `ordering_preferences`, trigger `publication_reviews_decision_notice`) |
| Backup verification (staging path) | 43 / 46–48 / 49 | 43 / 46–49 / 50 |

`verify_backup.py` is shared with production; production always passes its exact receipt count, so its accepted set (46–49) is unchanged.

## Still to do before any run (Owner-gated)
1. Merge PR #157 into ChatGPT's R03 branch, then that branch into `main` after hosted CI is green. Staging deploys the tip of `main` (TCDC-STAGING-TIP-DEPLOY).
2. Owner dispatches `staging-deploy.yml` (verify-only first, then deploy) through its protected Environment. The run takes the verified backup first; counts of profiles and MFA factors are floors.
3. After deploy: confirm 50 receipts and the six new objects; check the merchant screens (public profile, map link, catalogue order, notices, ordering wish) with a synthetic account.
4. Production re-pin is a separate, later step and needs staging acceptance first.

## Not covered
- The Git Bash fallback (`scripts/staging-exec-final/0*.sh`) still supports 43 → 47 only; use the protected workflow.
- Rollback is forward-fix only (MFA factors exist); never re-promote an older Worker. 0050 is additive; older Workers ignore its tables.
- `RELEASE.pin` `SOURCE_COMMIT`/`BUNDLE_SHA256` are not used by the tip-deploy workflow; asset count and migration pins still are.

## Evidence (local)
See the PR; staging workflow tests include a new 49 → 50 forward-recovery case.
