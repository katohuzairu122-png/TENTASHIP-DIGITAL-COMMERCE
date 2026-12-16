# PC-05 — Industry-specific operational completion

Baseline PC-04 v0.24.0; candidate v0.25.0. Release remains NO-GO. This is a partial implementation of the five PC-05 blocks, not industry certification.

| Block | Implemented foundation | Unresolved |
|---|---|---|
| A — restaurant/cafe/hospitality | branch preparation queue from accepted/in-progress/ready orders, booking windows for table/room resources | kitchen stations, item-level preparation, printing, hotel inventory, table capacity, room check-in/out, staff authority |
| B — fashion/jewellery | variant-aware private barcode identity, pack rules, viewing/fitting booking windows | serial/lot traceability, warranties, fitting and jewellery workflows, returns |
| C — supermarket/electronics/retail | numeric barcode registration and lookup, pack rules | scanner/device acceptance, GS1 validation, POS write integration, expiration and lot handling, warranty processing |
| D — construction/furniture/wholesale | minimum and pack multiple rules across direct orders, reservations and quotations | fractional units, negotiated contract/tier rules, delivery scheduling, supplier workflows |
| E — professional/appointments | weekly UTC availability and min/max duration rules; existing overlap enforcement | timezone-local calendar, holidays, rescheduling, capacity >1, reminders |

## Implementation boundaries

- `0018_industry_operations.sql` adds three rule/mapping tables with tenant foreign keys. All 17 inherited migration files are byte-identical. The full manifest expectation in inherited tests increases to 18; stale fixture expectation increases to 17. Old migrations themselves remain unchanged.
- Existing policies default to unrestricted (minimum/multiple=1; booking rules absent). Empty configured booking windows close the resource for new requests. No automatic activation of transactional features. Rule updates use expected revision; same transaction validates new orders, amendments, acceptance, booking submission and confirmation, product reservation confirmation, quotation submission/offer and conversion. Public guest pages show quantity rules; public request discovery shows booking schedule and duration. Accepted records are not retroactively altered; valid existing offers may still be accepted under their original terms. Idempotent replay preserves existing records. Rule changes are live, separate from immutable catalogue publications. Pending requests may require correction or cancellation. Quantity checks are per variant line, not per SKU-family aggregate. Rules are scoped to entries, not independent price or billing policy. Max direct-order and reservation quantity 100; larger minima are quotation-only, up to 1,000,000. These are provisional decisions.
- Booking schedule uses UTC days, 0=Monday, 6=Sunday. Windows are half-open, non-overlapping and can cover consecutive dates if contiguous. No holiday or local timezone scheduling; customers enter device-local time and are shown UTC rule text. Existing 90-day horizon, 7-day maximum, resource capacity one, and confirmation overlap guard are preserved. Config changes do not cancel existing confirmed bookings. No rescheduling implementation.
- Barcode lookup is tenant-private, owner/manager only; numeric 8–14 chars preserve leading zeros. Mapping binds normalized variant options and rejects stale identity; not a GS1 validator, does not guarantee global uniqueness and does not record a sale. Mapping revision must be provided to reassign a code; stale mappings require manual revision knowledge in this UI. No scanner hardware test. No public product lookup by barcode.
- Queue contains up to 100 oldest active restaurant/hospitality branch orders, with truncation flag, no secret or financial amount. Orders without branch excluded. Queue read-only, no new order lifecycle; transition via existing merchant order inbox. No staff privilege extension.
- `/merchant/operations` uses in-memory bearer login and explicit identifiers, GET then revision-checked PUT. JSON booking windows and result views are provisional. Browser interaction/accessibility not certified.

## Verification

Inherited regression run: 299 tests passed. Initial new suite: 9 passed, 1 error due to expected display-case options in the test (stored variant identity is normalized by the inherited inventory engine); corrected assertion, ten new tests passed. Additional conversion rule test included in final combined suite. 25 real loopback HTTP checks, static JS syntax and 17 inherited migrations verified. Evidence files in `docs/evidence/PC05-*`. Final suite count recorded in `PC05-regression-final.txt`.

## Release decisions

RB-04, RB-05, RB-07 and RB-08 remain open. No production infrastructure, cloud expenditure, live payments or external integrations activated. No legal certification. The shared operational rules and provisional limits need owner ratification. Existing Tentaship Loyalty and Studio remain untouched.
