# TCDC-PC-04 — Commercial Transactions and Fulfilment Completion

Version 0.24.0; baseline 0.23.0. Local implementation only. Production NO-GO. Existing Tentaship Loyalty/Studio and external providers untouched.

## Delivered

- PC-04A: guest-authenticated submitted-order amendments with exact revision, current publication, server pricing, currency lock, immutable before/after snapshots. Order submission retries with the original body return the current order, not a second order. Accepted orders may be cancelled only by an authorized merchant via compensation; no guest self-cancellation after acceptance.
- PC-04B: new acceptances record immutable stock allocations, including empty allocations for untracked orders. Compensation before preparation starts, only if no financial declarations and no subsequent physical recount/reconciliation for any allocation. All allocations restored atomically; legacy accepted orders lacking receipts are blocked. Product reservation conversion uses guest preview and exact price consent, then authorized merchant conversion. Hold must remain held and unexpired, current publication unchanged, item identity and quantity match, commercial gates open and branch stock schedule open. Consumes hold, creates accepted order, records stock deduction and conversion link in one writer transaction. Converted requests are completed; original reservation key authorizes order tracking. Conversion replay returns the existing order. Existing request cancellation by merchant can invalidate consent; direct guest revocation after authorization remains absent.
- PC-04C: guest counteroffer on unexpired offered quotation in same currency, revision-checked. Counteroffer invalidates the merchant offer and returns request to submitted; immutable history records amount/terms, merchant must issue a new offer before acceptance. Advanced booking calendars, rescheduling and quote-to-order conversion remain pending.
- PC-04D: read-only comparison of merchant-supplied external gross receipt/refund totals against offline journal. Does not verify settlements or alter funds; provider abstraction and real provider integration remain pending. Existing finance declaration limits preserved.
- PC-04E: `/transactions` standalone local workspace links from order, request and finance pages. It exposes the six new APIs using authorized reference/key and explicit consent preview. HTTP and JS syntax validation only; browser behavior not certified. No new tax receipts, legal invoices, courier or fulfilment tracking.

## API contract (all JSON, Bearer session or private guest key)

- POST `/api/v1/public/orders/{order}/amend`: expected_revision, version, lines (existing basket schema).
- POST `/api/v1/businesses/{business}/orders/{order}/compensate`: expected_revision, reason.
- GET `/api/v1/public/requests/{request}/conversion`: preview exact price or retrieve linked order.
- POST same conversion path: expected_revision, amount_minor, currency. This authorizes but does not create the order.
- POST `/api/v1/businesses/{business}/commercial-requests/{request}/convert`: expected_revision. Merchant must be owner or manager. Returns accepted order or idempotent prior result.
- POST `/api/v1/public/requests/{request}/counteroffer`: expected_revision, amount_minor, currency, terms.
- POST `/api/v1/businesses/{business}/orders/{order}/reconcile`: currency, external_received_minor, external_refunded_minor. Comparison only.

## Migration and validation

New migration 0017_transaction_controls.sql creates order_allocation_receipts, order_amendments and reservation_conversions. Prior 16 migrations unchanged. Updated inherited migration-count assertions including stale fixture (17 current / 16 stale); no readiness bypass. New transaction tests, full regression log and 24 loopback HTTP checks in docs/evidence. Run with synthetic data only.

## Provisional decisions and release gaps

Policy choices require owner ratification: cancellation limited to accepted/unstarted/no-finance orders; block compensation after any reconcile event; use original guest key for linked order; require exact unchanged publication and same-currency counteroffers. Guest consent currently has no direct revoke API; merchant cancellation or expiry prevents conversion. No automated expiry scheduler, real payment abstraction, tax compliance, cancellation after preparation/payment, returns workflow, delivery service integration, or full merchant graphical editing. Existing local WSGI/SQLite security and concurrency validation does not establish hosted scalability. Existing production architecture, verification, licensing and browser blockers remain. RB-04/05/06 open. No live funds or deployment authorized.
