# Staging pipeline re-pin: migration 0051 (prepared, not executed)

Owner authorization (2026-01-01, R02 staging preparation): re-pin the staging pipeline for migration 0051, subject to verifying the exact reviewed head, all mandatory CI checks, migration compatibility, backup integrity and the existing release protections. This authorizes the **re-pin source change only**. No deployment, remote migration, Access/DNS change or production action has been run.

| Item | Before | After |
|---|---|---|
| Final ledger | 50 | **51** |
| Accepted starting ledgers | 43; 46–49; 50 | 43; **46–50** (only missing files applied; existing receipts verified against pins, never replayed); 51 = already migrated |
| Pins | 0044–0050 | + `MIGRATION_0051_SHA256` (equals the migration bytes; checked by `verify_release_package.py` and tests) |
| Post-migration object check | 24 objects | 34 (adds `order_limit_default`, `order_limits`, `commerce_orders_open_cap`, `order_notification_subscriptions`, `notification_outbox`, `notification_outbox_due`, `notification_receipts`, its two append-only triggers, `commerce_orders_notify`) |
| Backup verification (staging path) | 43 / 46–49 / 50 | 43 / 46–50 / 51 |

The production pipeline is **unchanged** (pinned to 0001–0049; a package carrying 0050+ is refused). `verify_backup.py`'s production path still accepts exactly 46–49.

## What 0051 does (for the reviewer)
Adds a per-business open-order limit (default 100, proposed; trigger-enforced, customers see HTTP 429 `business_busy`) and the provider-independent notification outbox (subscriptions, outbox, append-only receipts, order-state trigger). Purely additive; older Workers ignore the new tables. Every notification channel is disabled by default; no provider is contacted.

## Still to do before any run (Owner-gated)
1. Merge the R02 PR after hosted CI is green on the exact head. Staging deploys the tip of `main` (TCDC-STAGING-TIP-DEPLOY) through the protected Environment.
2. Owner dispatches `staging-deploy.yml`: verify-only first (preflight + verified backup), then deploy. Profile and MFA-factor counts are floors; the backup is verified before any migration.
3. After deploy: confirm 51 receipts and the 10 new objects; run the R02 staging checklist (customer pages, merchant order cards, limit 429, notification panel says "not switched on").
4. Production re-pin is a separate, later step and needs staging acceptance first.

## Not covered
- The Git Bash fallback scripts (`scripts/staging-exec-final/0*.sh`) still stop at the older set; use the protected workflow.
- Rollback is forward-fix only (MFA factors exist); never re-promote an older Worker.
- `RELEASE.pin` `SOURCE_COMMIT`/`BUNDLE_SHA256` are not used by the tip-deploy workflow; asset count and migration pins still are.

## Evidence (local)
`tests/test_staging_deploy_workflow.py` (new 50 → 51 forward-recovery case, updated 49/47/46 cases), `scripts/verify_release_package.py` with `SOURCE_ONLY=[]`. See the PR for hosted results.
