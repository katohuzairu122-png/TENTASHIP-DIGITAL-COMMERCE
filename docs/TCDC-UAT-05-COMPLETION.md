# TCDC-UAT-05 — Consolidated release verification (repository side; provisional)

Status: IMPLEMENTED — VALIDATION PENDING (hosted CI for the UAT-05 branch, staging acceptance, physical devices). Production NO-GO. No remote action was taken.

## 05A Hosted CI (PR 93)
Head `cb82c31`: every required check passed except `browser`, still running at the time of writing; merge only after it passes.

## 05B Pipeline reconciliation (0044 and 0045)
- Staging D1 read-only check: 43 receipts (verified through the SELECT-only connector). The deploy pipeline now expects before = 43, after = 45 and applies `0044_session_policy.sql` then `0045_media_cleanup.sql`; checks their objects, preserves the protected-count and Access probes, and keeps forward recovery from 45 receipts.
- `scripts/staging-exec-final/RELEASE.pin` carries the verified migration hashes; `SOURCE_COMMIT` and `BUNDLE_SHA256` are UNSET on purpose (scripts refuse to run) until a pins-only change fills them from the MERGED commit. Migration hashes: see the pin file.
- `scripts/verify_release_package.py`, `verify_backup.py`, the Git Bash fallback (`staging-exec-final`) and the workflow text were updated; `tests/test_staging_deploy_workflow.py` was re-based (43 → 45 scenarios, 82 tests pass) without removing any test.
- Cumulative package: `python3 scripts/staging_package.py` after the merge (never contacts Cloudflare).

## 05C Closure
- Migration 0045 replaces the unconditional "images never deleted" trigger by a guarded one: a row may be deleted only if it is older than one hour and no draft product detail, catalogue version (published or historical) or review snapshot of the same business mentions its URL. Updates stay refused.
- Owner-only `POST /api/v1/businesses/{id}/media/cleanup` removes at most 25 per call, audited, and deletes the private R2 replica best-effort (a leftover replica can never be served because every read re-checks the database row). The Manage photos screen has "Free up unused photo storage".
- The preview shows "Open published menu" when a live menu exists (new tab; the preview itself stays side-effect free).
- Owner decisions, NOT approved commercial policy: the five-photo limit per product (proposed; `PRODUCT_PHOTO_LIMIT`) and the 50-listing limit (live operator policy value, adjustable without a release).

## 05E/F Production preparation (nothing provisioned)
Restricted production runtime (`production` / `restricted-production-v1`) behind Access on `tentaship.uk` only; contract, generator and isolation tests; runbook with Owner actions and rollback: `docs/TCDC-OFFICIAL-DOMAIN-RUNBOOK.md`. The `tentaship.uk` zone could not be inspected (connector 403): status UNVERIFIED.

## Open
Hosted CI on the UAT-05 branch; staging deploy and acceptance; physical-device checks; production resources, Access application, secrets, DNS/custom-domain binding and public-onboarding decision (all Owner-authorised); fr/ar translation review; unreferenced-image retention beyond one hour is an Owner decision.
