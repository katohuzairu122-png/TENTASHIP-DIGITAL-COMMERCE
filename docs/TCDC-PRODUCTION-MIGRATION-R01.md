# TCDC-PRODUCTION-MIGRATION-R01 — register and evidence (provisional; nothing deployed by this change)

## Reverified state (2026-12-28, read-only)
| Item | Result | Source |
|---|---|---|
| Production ledger | 46 receipts, last `0046_trust_support.sql`. **Reverified again after the Owner acceptance addendum:** 1 profile, 1 MFA factor, 1 user, 1 business, 1 session (physical-Android registration, MFA and Novara creation). An earlier read showed 0 profiles, before that registration | D1 query, `tentaship-commerce-db-production` |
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

## Owner Acceptance Addendum (2026-12-28) — corrections 1–8
Baseline reverified read-only just now: 46 receipts, 1 profile, 1 MFA factor, 1 user, 1 session, 1 business. The migration has NOT been applied; no backup has been taken; nothing is deployed.

| # | Correction | Status |
|---|---|---|
| 1 | Preserve accounts, businesses, MFA, sessions through 0047 | 0047 only adds `capacity_usage`, `product_media_r2` and triggers (no table rebuild, no deletes). The pipeline now records users, businesses, memberships, profiles and MFA factors before and fails if any **decreases** afterwards (exact match in restricted mode; growth allowed in public mode because registration stays open). The existing backup-export verification and FK check are unchanged. Sessions are not compared (they expire hourly by design); the single live session is expected to survive because 0047 does not touch `sessions`, but this is verified only after the real run. |
| 2 | Never restore an empty DB or copy staging data | No restore path exists in the production pipeline; the generator refuses the staging D1 id. Unchanged. |
| 3 | Remove STAGING / TEST and local-development notices in production | Implemented in merged PR 118 (Worker rewrites by `TCDC_ENVIRONMENT`, throws if wording survives). **Not live** until the pipeline deploys. The static pages still carry the staging wording by design and are relabelled at serve time. |
| 4 | Unify branding | `/transactions` (Worker-served, merchant) had no brand bar; it now has the shared bar and install metadata. `/merchant` and `/merchant/orders` now declare the manifest. New test: every Worker-served page has the brand bar, the Commerce wordmark and (non-institutional) the manifest. The non-Worker legacy pages (account-security, editor, images, operations, transactions.html) are Python-fallback-only and were left alone. |
| 5 | PWA install, update, caching, offline | Verified in local Chromium: manifest, theme colour, icons, service worker registered and controlling, **no Cache Storage entries**. The service worker stays network-only (no private data is stored) and now returns a static "You are offline" notice (503, `no-store`) instead of the browser error page; unit-tested with a stubbed fetch. Updates take effect on the next load (`skipWaiting` + `clients.claim`). **Not proven here:** true offline navigation in a real browser (Playwright's offline switch does not reach service-worker fetches), install prompts on a physical Android/iOS device. Offline browsing of pages is deliberately NOT provided. |
| 6 | Recovery-code regeneration | `POST /api/v1/auth/mfa/recovery-codes` (session + current password + live authenticator or unused recovery code). One batch: the proof is fenced once (TOTP replay counter or code consumed), 8 new codes inserted, every other code deleted; a lost race or bad proof changes nothing. Settings card "New recovery codes" shown only when enrolled. Tests: old codes refused, new ones single-use, TOTP replay refused, recovery code can authorize, 3-way race has one winner and exactly 8 stored codes, anonymous/other-account/no-factor refused. **No audit event row**: `merchant_mfa_events` CHECK lists four event names and migrations are frozen. Owner decision: approve migration 0048 for a `recovery_codes_regenerated` event (staging first). |
| 7 | Preserve MFA, approvals, free onboarding | No change to any of them. |
| 8 | Protected production migration and regression | NOT DONE: needs the open gates, the Owner-run protected pipeline and a verified backup. Procedure below. |

### Before/after verification the Owner pipeline run must produce
Before: receipts 46; profiles/MFA/users/businesses/memberships as recorded in `COUNTS` (live read: 1/1/1/1/…); verified encrypted-or-checksummed backup. After: receipts 47; FK check `[]`; `capacity_usage` rows present and equal to live counts; each preserved count not lower than before; free-onboarding grant for every profile (the existing profile gets one by the 0047 backfill check, verified by the pipeline); anonymous browsing 200, protected routes 401/403/404, cross-site POST refused, no staging wording. Sign-in of the existing merchant with MFA must be exercised by the Owner on the real device (not automatable by the agent).

### Known pipeline limitation
The export-versus-live table-count comparison is exact; a public registration landing between export and count would fail the backup step. Re-run it; do not weaken it.
