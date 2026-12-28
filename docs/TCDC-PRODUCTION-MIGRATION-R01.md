# TCDC-PRODUCTION-MIGRATION-R01 — register and evidence (provisional; nothing deployed by this change)

## Reverified state (2026-12-28, read-only)
| Item | Result | Source |
|---|---|---|
| Production ledger | 46 receipts, last `0046_trust_support.sql`; 0 profiles, 0 MFA factors | D1 query, `tentaship-commerce-db-production` |
| Staging ledger | 47 receipts, last `0047_capacity.sql`; 4 profiles, 2 MFA factors | D1 query, `tentaship-commerce-db-staging` |
| Latest staging deploy run | `52141380002` on `d209cab` (12-27). **`aee4351` (UAT-FINAL-R01) is NOT deployed to staging.** Staging Worker last modified 2026-12-27T17:01Z | Actions runs; Workers list |
| Production Worker | modified 2026-12-28T04:34Z outside the pipeline (Owner-operated public runtime). Source commit and version ID not recorded. `/api/v1/platform/capacity` returns 404, so it predates the 0047 code, consistent with the 46-receipt database | Workers list; anonymous probe |
| Production workflow runs | none ever | Actions runs |
| Anonymous probes (production) | health, discover, merchant/personal, manifest, assets: 200; protected business, profile, platform and session routes: 401; cross-site login POST: 403 | curl |
| Production labels | `/merchant/personal` still shows the STAGING / TEST badge and "Local development only" (fix is in PR 118, not deployed to production) | curl |

## Reconciled in source (this change)
Pipeline accepts `public-production-v1`: contract, both generators, preparation checks, workflow input checks, public acceptance (anonymous 200; protected operations refuse; cross-site mutation refused; no staging/development labels). Restricted mode keeps its Access requirements. Pilot e-mail refused in public mode. Locks unchanged.

## Release gates (all still OPEN; no gate marked passed)
1. ci_green_on_pinned_commit: CI is green on `32c78c6`'s ancestors; the production pin commit does not exist yet.
2. owner_release_approval_recorded: Owner.
3. staging_migration_0047_applied_and_accepted: 0047 is applied on staging, but the current release (`aee4351`) is not deployed or accepted there.
4. production_backup_verified: not performed (production holds no accounts; still required before migrating).
5. credential_rotation_completed: Owner.
6. access_policy_unchanged_confirmed: **superseded in fact** — the production Access application was removed by the Owner. Owner decision needed: replace this gate with a public-runtime boundary acceptance gate. Not reworded here, because editing the mandatory allowlist would lower the gate set.
7. real_device_and_accessibility_acceptance, 8. legal_and_privacy_text_approved, 9. support_email_configured, 10. cloudflare_free_tier_usage_reviewed: not done.

## Owner decisions and actions required
- Dispatch the staging deploy for `aee4351` (inputs in the PR 119 description) and approve the `staging` Environment; then staging acceptance.
- State the source commit of the production Worker you deployed by hand, or accept that it is replaced by the pipeline.
- Decide the access-policy gate replacement; set `PRODUCTION_DEPLOY_ENABLED`; create the `production` Environment secrets (`CLOUDFLARE_API_TOKEN`, `TCDC_NAMESPACE`); approve release.
- The public site currently shows staging labels and has no 0047 capacity protection; both are fixed only by the pipeline release.
