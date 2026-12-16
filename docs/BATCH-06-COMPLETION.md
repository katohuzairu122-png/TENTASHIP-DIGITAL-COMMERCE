# TCDC-06 — Inventory and Availability
Version 0.6.0 — local implementation verified, production acceptance pending. Cumulative Batch 05 source extended, not rebuilt.

- 06A Stock management: integer on-hand balances, available and held counts, stable item IDs, revision-checked physical counts. Local verified; no fractional quantities or purchasing integration.
- 06B Branch inventory: composite tenant-scoped foreign keys, shared item identity across independent branch balances, role and branch authorization. Local verified; transfers and branch stock UI pending.
- 06C Availability: timezone-aware recurring weekly windows, validation, closed/unrestricted states. Partial; date exceptions, guest availability display and visual editor pending.
- 06D Reservation/reconciliation: serializable local write transaction (BEGIN IMMEDIATE), no oversell in tested race, idempotent holds and terminal transitions, expiration and audit sweep. Partial; no order binding or scheduled sweep, production concurrency certification pending.
- 06E Alerts/audit: computed threshold flag and append-only event history, reconciliation reason, actor and quantity delta. Partial; actual alert notifications, complete paging, retention/export policy pending.

## Evidence
- `python -m unittest discover -s tests -v`: 100 tests passed (78 inherited, 22 added); three inherited ledger count assertions advanced from 4 to 5 and invalid migration test filename moved from 0005 to 0006. Earlier migrations byte-for-byte identical to Batch 05 archive.
- `PYTHONPATH=. python scripts/batch06_smoke.py`: 27 HTTP checks pass on an ephemeral loopback server.
- Migration from Batch 05 verified with existing business, branch and catalogue entry.
- Negative tests: cross-tenant, branch staff mutation, duplicate/overlarge holds, stale revision, reconcile below holds, expired consume, linked entry deletion, variant mutation, invalid schedule, audit mutation, wrong reservation context.
- Concurrent two-worker stock test: two holds of 3 against 5 units; one success, one conflict, 2 remain.

## Decisions / blockers
Provisional local stack maintained. Weekly availability and item-branch reservation semantics are proposed local conventions, not approved commercial policy. Stable identity tied to normalized SKU/options; no change of tracked variant identity or deletion yet. Catalogue publishing stays immutable and private inventory isn't leaked into public snapshots. No guest availability overlay. Internal holds do not constitute a sale or order. Low-stock flag is computed, not a push alert. Production DB concurrency, scale, data retention, hosted CI, UI and operational readiness remain unverified. No production infrastructure, migrations, billing, external repository or other Tentaship system touched. Next Batch 07: digital storefront design engine. Do not declare previous partial blocks completed.
