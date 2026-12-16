# PCOM-B04 — Digital Storefront (v0.34.0)

Baseline: PCOM-B03-FINAL v0.33.1. Local synthetic implementation; production NO-GO.

## Delivered
- PCOM-09: authenticated merchant storefront configuration and public storefront rendering from the existing immutable catalogue publication. Draft-only, withdrawn and eligibility-revoked content is unavailable. Existing catalogue, media, pricing and commerce rules remain authoritative.
- PCOM-10: stable `/shop/{business_id}`, `/shop/{business_id}/item/{entry_id}`, short `/s/{alias}` routes, and downloadable owner/manager QR code. Aliases are globally unique and permanently reserved to their original tenant, including historical aliases. Redirects are local and non-cacheable and exist only while the storefront is published. Item names may change without changing their links; removed items stop resolving after republication. Canonical links use opaque existing identifiers. QR origin comes only from trusted loopback configuration, not the request Host.
- Migration 0024 adds two tenant-scoped tables and immutable binding/alias guards. No inherited migration altered. Owner-only configuration, owner/manager reads, optimistic revisions and atomic collision protection. The existing merchant workspace includes links and QR download.

## Decisions and limitations
One catalogue is permanently bound per profile in this local candidate; replacement or multi-catalogue aggregation requires a later continuity policy. Aliases are lowercase ASCII, 3–40 characters with reserved words blocked; at most 20 per profile, never released. This is a provisional local abuse safeguard, not a commercial entitlement; production alias abuse and trademark review remain necessary. Product links use immutable entry IDs rather than vanity names. Public media and pricing inherit current snapshot behaviour. Existing checkout and booking engines are unchanged. Loopback links are not public internet URLs. No DNS, public hosting, actual social sharing, live payments, or real customer data. Browser accessibility and real-device acceptance remain outstanding.

## Reproduction
`python -m unittest discover -s tests -v`

`PYTHONPATH=. python scripts/pcom_b04_smoke.py`

`node scripts/pcom_b03_final_js_test.cjs`

Validation evidence in `evidence/pcom-b04/`. The initial full regression exposed a stale fixture count after migration 0024; corrected expected remaining migrations to 23 without changing the readiness guard.

## Repository transition
The intended independent GitHub repository was found as `katohuzairu122-png/TENTASHIP-PERSONAL-COMMERCE`, public and reported empty. Initial README creation and subsequent readback returned connector errors. No successful commit, branch, PR or CI run is verified. Confirm intended repository visibility before importing the cumulative source and internal evidence. Do not publish credentials, real data or private institutional documents. Production release remains unauthorized.

## Final validation
- Full automated regression: 386/386 passed, including 9 new B04 tests.
- HTTP smoke: 103/103 checks passed.
- JavaScript contract checks: 21/21 passed; all static JavaScript syntax checks passed.
- Migration integrity: 23 inherited files byte-identical; 0024 appended. Upgrade, repeat migration, and foreign-key integrity covered by the B04 test suite.
- Browser attempt: blocked by `ERR_BLOCKED_BY_ADMINISTRATOR` at local merchant navigation; no real-browser certification.
