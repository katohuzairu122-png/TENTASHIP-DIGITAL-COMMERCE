# TCDC permanent migration governance

Applies to every D1 migration (0048 and later). Production remains separately authorised; this document adds no authority.

## Lifecycle (each stage needs the evidence of the previous one)
1. **Development**: append-only migration with a pinned SHA-256; historical files never edited; tests and a rehearsal against a disposable database.
2. **Staging migration**: applied only through the protected staging pipeline, pinned commit and bundle, verified backup first.
3. **Staging acceptance**: receipts, foreign-key check, protected counts unchanged, authenticated browser acceptance recorded.
4. **Owner approval**: a recorded decision naming the commit, the migration and the accepted staging evidence.
5. **Production backup**: encrypted, verified and restorable (D1 export plus media custody decision) before any change.
6. **Production migration**: only through the protected production pipeline, from the pinned commit, with every gate `passed` and evidenced.
7. **Post-deployment verification**: receipts, foreign keys, counters, account preservation, anonymous and protected endpoint acceptance, labels.

## Enforcement
- `tests/test_migration_governance.py` (CI): a migration may be listed for production only if staging already lists it; both pins hold the identical hash; production's expected receipt count never exceeds staging's.
- Production workflow: gate register (`GATES.json` / `check_gates.mjs`), pins-only release commit, repository variable `PRODUCTION_DEPLOY_ENABLED`, protected `production` Environment.
- Never apply a migration to production by hand, with `wrangler d1` or the dashboard, and never re-apply a receipted migration.
- Rollback is forward-fix once real accounts, orders or MFA factors exist; never re-promote a Worker older than the oldest applied migration.
