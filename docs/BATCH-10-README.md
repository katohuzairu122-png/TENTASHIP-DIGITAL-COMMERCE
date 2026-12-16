# TCDC v0.10.0 — Universal Order Management

Cumulative local Python/SQLite/WSGI prototype. No hosted or production resources changed. Requires Python 3.11+ and qrcode 8.2.

## Run

```sh
python -m pip install -r requirements.txt
python -m tcdc serve
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch10_smoke.py
```

See previous batch READMEs in `docs/` for onboarding, publishing, inventory, QR and estimate API setup. Owner/manager enables order requests for an existing catalogue with authenticated PUT `/api/v1/businesses/{business_id}/catalogues/{catalogue_id}/ordering`, JSON `{"enabled":true}`. Disabled by default. No provider or paid activation is implied. Visit the published `/commerce/store/{catalogue_id}` or `/commerce/q/{qr_id}`. Prepare an estimate, then submit an order request. The browser uses a cryptographically generated 256-bit request/tracking key; identical retries reuse the same key. Save the order reference and tracking key privately; `/track-order` can recover status even if the catalogue is withdrawn. Do not share the key. Browser session storage holds the local order recovery credential; no contact data or payment details collected. The interface supports one tracked order per destination/publication tab; use independent tracking page and API for other requests. Browser workflow still needs acceptance testing.

## API

- POST `/api/v1/public/commerce/{store|q}/{id}/orders`: estimate payload from Batch 09 plus `request_token` (64 lowercase hex characters generated securely by client). Returns 201 first time, 200 exact retry, 409 conflicting reuse. Order request must use a single currency; only server-calculated published prices are stored. No stock or payment commitment at submission.
- GET `/api/v1/public/orders/{id}` with `Authorization: Bearer {request_token}`; POST `/api/v1/public/orders/{id}/cancel` with same auth and `{"expected_revision":1}`. Only submitted requests can be cancelled; already-cancelled retry is idempotent. Never put keys in URLs.
- GET `/api/v1/businesses/{id}/orders` (latest 100), GET `/api/v1/businesses/{id}/orders/{order_id}`, POST same path plus `/transition` with `{"state":"accepted","expected_revision":1,"branch_id":"optional branch UUID"}`. Owner/manager only; `/merchant/orders` provides a provisional manual session-token inbox, polling every 10 seconds. Session token is not persisted there.
- State machine: submitted → accepted → in_progress → ready → fulfilled. Submitted may instead be rejected or cancelled. No post-acceptance cancellation, modification, payment, returns or refund workflow. Accepted order snapshot remains historical; price edits do not rewrite it. Merchant confirmation is explicit.

## Inventory policy (provisional)

Guest submission does not reserve stock. Acceptance atomically deducts tracked stock and appends an inventory event, respecting unexpired holds and weekly schedules. A branch is required for tracked items; QR-specified branch cannot change. Untracked items/services rely on merchant confirmation, not a system stock guarantee. Missing stock, stale revisions, unavailable catalogue, changed tracked variant or insufficient capacity reject acceptance. Multi-line allocations roll back together on failure. Cancellation before acceptance does not affect stock. Post-acceptance cancellation is disabled until a safe compensating inventory policy is approved. No actual payment, taxes, charges or fulfilment guarantees. No authority to ship, sell regulated goods, or collect payment created.

## Validation and limitations

155 automated tests (138 inherited + 17 new), 15 real loopback HTTP checks, JavaScript syntax checks and migration upgrade from seven to eight migrations. Preserve prior migration files byte-for-byte. Browser acceptance is not certified; the previous Chromium blocker remains. 10-second polling is not push real-time delivery. Manual operator sign-in/session-token entry, staff branch authorization, notifications, pagination, modification and post-acceptance cancellation, production rate limiting, recovery/retention policies, guest contact, checkout and payment are pending. Order request enablement, single-currency restriction, stock deduction at acceptance and role/transition policy are provisional owner decisions. No production resources provisioned.
