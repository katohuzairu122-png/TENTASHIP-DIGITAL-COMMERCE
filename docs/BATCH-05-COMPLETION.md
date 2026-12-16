# Batch 05 completion report — v0.5.0
Date: 2026-12-16. Local cumulative development from v0.4.0. No production action.

| Block | Delivered | Status |
|---|---|---|
| 05A | Product/service detail records with SKU and description; tenant-scoped CRUD through existing entries and full detail replacement | Local verified for implemented scope |
| 05B | Bounded variants with size/colour/custom options, per-entry SKU and combination uniqueness, price override | Partial: durable variant IDs and stock integration pending |
| 05C | Validated specifications and custom attributes | Local verified |
| 05D | Descriptions plus bounded HTTPS image/video references and alt metadata | Partial: binary upload, processing, moderation, secure serving, UI pending |
| 05E | Integer minor-unit prices, fixed discounts, ordered bulk tiers, variant override | Partial: transaction calculation, promotion schedules, tax, full currency support pending |

Migration 0004_product_details.sql adds a composite tenant-scoped foreign key with cascade deletion. Prior migration checksums are preserved. New details are incorporated into draft snapshots and immutable published snapshots. Authorization reuses Catalogue.auth and Identity membership checks. Optimistic concurrency uses catalogue revision; rejected mutations roll back. No arbitrary private fields allowed. Unknown/oversized inputs fail validation. No remote media request is made. Public SKU and attributes are merchant-provided; they are not globally unique. Existing old snapshots are unchanged.

Validation: `python -m unittest discover -s tests -v` (78 tests, including 61 inherited); `PYTHONPATH=. python scripts/batch05_smoke.py` (18 HTTP checks). Raw logs alongside this report. Inherited migration-count assertions updated to four and bad migration ordinal moved to 0005; existing behavioral tests preserved. Tested sequential upgrade from Batch 04, data preservation, authorization, atomic rejection and published isolation.

Outstanding: merchant/customer browser UI, stable variant identity, full stock linkage, secure upload and media delivery, complete checkout pricing and taxes, production security and hosted infrastructure. Python/SQLite and currency list remain provisional. No production credentials, paid resources or Loyalty/Studio changes. Next: Batch 06 — Inventory and Availability; establish durable variant identities and inventory mapping first.
