# TCDC-PRODUCTION-FINAL-R05A–H — staging deployment evidence and final release assessment

Date 2026-12-27. Classification: **PRODUCTION NO-GO** (staging deployed and migration-verified; owner gates and device/hosted acceptance open).

> **Status note, 2026-12-29:** this assessment describes 2026-12-27 and is partly superseded. Staging later received migrations 0048–0049 and a newer reviewed release; production moved to the Owner-approved public runtime (`public-production-v1`), so gate 1 in section 5 (Cloudflare Access application for `tentaship.uk`) no longer describes the production design. See `docs/TCDC-PRODUCTION-MIGRATION-R01.md` and `docs/TCDC-STAGING-REPIN-48-49.md`. Production remains NO-GO.

## 1. Staging deployment (R05A) — actual evidence
* Workflow run `52105443521` (staging-deploy), dispatched from `main` (5004ae7), source `9803e44d7270145e8500c237f2ecb498ef6b2381`, mode `deploy`; Environment approval given by the Owner; conclusion **success** (both jobs, every step).
* Evidence artifact `17975280132` (redacted, no secrets). Bundle SHA-256 equals `RELEASE.pin`; 33 assets; Worker `tentaship-commerce-staging` version **35ff1358-4742-4603-8ae7-3d315a65d1d0** (baseline c58c41a9-619b-49b1-85f4-29c6c9a78d85); Worker secrets unchanged by name (2).
* Backup before change: Time Travel bookmark + verified SQL export (sha256 c8d5b155…, 132 tables, 281 rows, integrity ok).
* Ledger was already at 46: 0044–0046 skipped (verified receipts), **0047 applied alone**.

## 2. Migration verification (R05B) — independent read-only queries after deployment
*Provenance (checked 2026-12-29 against evidence artifact `staging-deploy-evidence-52105443521`): the artifact itself confirms receipts 47 ending `0047_capacity.sql` (sha256 75e9b557…), clean FK check, profiles 4, MFA factors 2 and every profile granted; its pre-change export counts also show 4 businesses, 11 catalogue entries and 1 media object. The `capacity_usage` counter values and the 7,499-byte media figure below come from separate read-only queries recorded by the author and are **not in the artifact**; they could not be re-verified here.*

| Check | Result |
|---|---|
| Receipts | 47, last `0047_capacity.sql` |
| `PRAGMA foreign_key_check` | 0 rows |
| Profiles / MFA factors | 4 / 2 (unchanged) |
| Free-onboarding grants | 4 (one per profile) |
| 0047 objects (`capacity_usage`, `product_media_r2`, triggers) | present |
| Counters vs authoritative counts | profiles 4=4, entries 11=11, media_bytes 7,499 = D1 media 7,499 (+0 in R2), d1_media_bytes 7,499 |
| Existing media | 1 row, D1-canonical, unchanged; `product_media_r2` 0 rows (no new upload yet) |

## 3. Runtime and operational acceptance (R05C/R05D/R05E) — what is and is not evidenced
* Verified: Worker live is the deployed version; D1 and R2 (`tentaship-commerce-media-staging`) bindings present; no unauthenticated 200 on six probes (all 302 to Access).
* Verified in hosted CI and locally on the same source (not on the deployed host): Node suite incl. R2 custody, capacity, tamper and migration-backfill tests; 3 Chromium browser tests; PostgreSQL 16 acceptance; route audit and public-security regression.
* **Not verifiable by the agent:** authenticated browser flows on the staging host (Cloudflare Access blocks it), Access policy contents, billing/allowance dashboards, real-device and WCAG checks, email delivery. Owner checklist (staging, signed in through Access): (1) sign in, MFA prompt works; (2) create a product with a picture; confirm the object appears in the staging R2 bucket and the picture displays; (3) `GET /api/v1/platform/capacity` as an operator shows four counters at level ok; (4) publish for review; (5) offline-payment declaration on a test order; (6) phone width and keyboard-only pass of the merchant screens; (7) fr/ar language switch.

## 4. Production preparation (R05F) — nothing unlocked
`scripts/production-deploy/RELEASE.pin` stays UNSET; `GATES.json` all 10 gates open; repository variable `PRODUCTION_DEPLOY_ENABLED` unset. Production is at 46 receipts and still needs 0047 and the capacity-protected Worker.
Activation procedure (Owner, after section 5 is closed):
1. Complete section 5 items and record each in `GATES.json` (pins-only PR).
2. Pins-only PR: `scripts/production-deploy/RELEASE.pin` → `SOURCE_COMMIT` = reviewed release commit, `BUNDLE_SHA256`/`ASSET_COUNT` from the hosted package build (migration 0047 hash already pinned: 75e9b557…). Merge.
3. Set repository variable `PRODUCTION_DEPLOY_ENABLED=true`.
4. Run **production-deploy** `mode=verify-only` (read-only: identity, pins, ledger 46, bookmark, verified export). Review the evidence artifact.
5. Run `mode=deploy`, confirmation `DEPLOY TO PRODUCTION`, approve the `production` Environment. The pipeline applies 0047 (+ object, counter and FK checks), deploys, and runs unauthenticated-access acceptance.
6. Unset `PRODUCTION_DEPLOY_ENABLED`.
Recovery: D1 Time Travel bookmark and verified export from the same run (restore to the bookmark); the Worker may be redeployed to the previous version only while no 0036+ data would be bypassed (never re-promote a pre-0037 Worker). R2 objects are not covered by D1 restore.

## 5. Genuine owner gates (R05G)
1. Cloudflare Access application for `tentaship.uk` with named pilot identities; production secrets `CLOUDFLARE_API_TOKEN`, `TCDC_NAMESPACE`, `TCDC_ACCESS_AUD` and variable `TCDC_ACCESS_ISSUER` in the `production` Environment.
2. Support email address and Cloudflare Email Routing; email stays disabled until set.
3. Credential rotation: the previously exposed staging password (`scripts/staging-exec-admin/admin.sh recover`), and the Cloudflare API token if it was ever shared.
4. R2 media backup custody decision for the pilot (R2 is outside D1 exports).
5. Legal acceptance of the DRAFT `/help` texts (professional review).
6. Real-device and WCAG verification; fr/ar translation review.
7. Cloudflare dashboard: confirm free plans for Workers, D1, R2 and set billing/usage alerts (the allowance is shared with other INFINICUS products).
8. Final release authorization (GO decision) by the Owner.

## 6. Final release assessment (R05H)
Engineering: staging runs the capacity-protected release with 47 verified receipts, intact accounts and MFA, clean FK, accurate counters. Production: **NO-GO** until section 5 is closed and the staging checklist in section 3 is signed off by the Owner. No production, DNS, Access, billing or other-product resource was touched.
