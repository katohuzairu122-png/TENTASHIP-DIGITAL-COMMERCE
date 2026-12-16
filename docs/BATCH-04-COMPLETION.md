# TCDC-04 — Universal Catalogue Engine
Version 0.4.0 | Local implementation | Owner ratification and production decisions pending

Baseline: TCDC-03-v0.3.0, cumulative source. Added 0003_catalogue.sql, catalogue.py, catalogue_api.py, test_catalogue.py. Integrated route dispatch without changing identity API. Migration 0001 and 0002 unchanged. Two inherited migration-count tests updated to expect three migrations; rollback test now uses the next migration number so invalid SQL actually runs instead of failing ordering first.

| Block | Delivered | Status |
|---|---|---|
| 04A | Tenant catalogue create/list/detail/edit/archive | Local verified, branch scopes deferred |
| 04B | Flat categories and collections, rename/remove, links/unlink | Local verified, hierarchy/order deferred |
| 04C | Product/service classification stubs with category checks | Local verified, full product model Batch 05 |
| 04D | Eight fixed industry profiles with display-only activation | Partial, configurable industry workflows deferred |
| 04E | Atomic revision-checked publish, immutable versions, anonymous current snapshot, unpublish/archive | Local verified, visual publishing, restore, retention and branch publication deferred |

Validation: `python -m unittest discover -s tests -v`: 61 tests passed (39 inherited, 22 new). See batch04-tests.txt. Security checks: API owner/manager roles, cross-tenant denial, same-catalogue FKs, staff denial, immediate revocation, anonymous draft denial, explicit allowlist, immutable snapshot triggers, invalid reference rejection and stale publish rejection. Batch 03 → 04 migration preserves existing business data. Snapshot consistency on draft edit and re-publish verified. Local-only, no externally hosted tests, production security certification or visual UI acceptance. Public JSON is not a customer-ready storefront. Business/branch authentication and operational gaps from earlier batches remain open. No external infrastructure created. Next Batch 05: product and service management; extend classification stubs, attributes, variants and pricing without breaking snapshot isolation.
