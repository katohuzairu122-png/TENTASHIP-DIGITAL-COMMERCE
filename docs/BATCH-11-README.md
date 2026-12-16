# TCDC v0.11.0 — Reservations, Bookings and Quotations

Cumulative independent local Python/SQLite/WSGI prototype. Requires Python 3.11+ and qrcode 8.2. No hosted resources or existing Tentaship systems changed. All nine migrations are packaged.

## Run

```sh
python -m pip install -r requirements.txt
python -m tcdc serve
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch11_smoke.py
node --check tcdc/static/requests.js
```

Prior setup and APIs: see `docs/BATCH-10-README.md` and preceding batch documents. Configure merchants and published catalogues using the existing identity and catalogue APIs. Every new request mode is independently disabled by default.

## Merchant setup and workflow

Authenticated owner/manager bearer token required. Replace `B`, `K`, and `R` with business, catalogue and request identifiers respectively.

- GET/PUT `/api/v1/businesses/B/catalogues/K/request-modes`: read modes; PUT `{"kind":"product","enabled":true}`. Valid kinds are `product`, `appointment`, `table`, `room`, `quote`.
- GET/POST `/api/v1/businesses/B/booking-resources`: create a capacity-one physical/service resource using `{"catalogue_id":"K","branch_id":"BRANCH","kind":"appointment","label":"Fitting room"}`. Resource labels are unique case-insensitively within branch and kind. Resource editing/retirement, shared resources across catalogues, and capacity schedules are pending.
- GET `/api/v1/businesses/B/commercial-requests`: latest 100 requests, including status and audit history. GET/POST `/api/v1/businesses/B/commercial-requests/R`: retrieve or apply revision-checked transition. Examples: `{"action":"confirm","expected_revision":1,"ttl_seconds":600}` (product); `{"action":"confirm","expected_revision":1}` (booking); `{"action":"offer","expected_revision":1,"offer":{"amount_minor":10000,"currency":"KWD","terms":"Collection only","expires_at":<future Unix seconds>}}` (quote). Only applicable actions are permitted. Merchant rejection applies to submitted requests; cancellation applies to confirmed product or booking requests; booking completion requires end time elapsed. Quotes may be revised before guest acceptance. No graphical merchant workspace in this batch.

## Guest interface and API

The public commerce page links to `/requests/store/K` or `/requests/q/QR`. `/track-request` permits independent recovery via reference and private key. The guest UI is implemented but browser acceptance is pending. The form converts device-local date/time to UTC seconds; users must check the intended timezone. No personal contact details required; do not place sensitive data in requirements or terms. A successful submit exposes the reference and private key in the tracking form (key masked); save them privately. Same form payload reuses the in-memory random key for exact retry; refreshing the page can lose the key.

GET `/api/v1/public/commerce/{store|q}/ID/requests` returns current public publication version, modes, branch/resource choices and scoped entry IDs. POST same endpoint with `{request_token,version,kind,branch_id,details}`. Use a random 64-character lowercase hex key per request. Details for product: `{entry_id,variant_sku,quantity}` (null SKU for non-variant); booking: `{resource_id,starts_at,ends_at}` (Unix seconds); quote: `{entry_id,quantity,requirements}`. Exact retry returns same request; conflicting reuse returns 409. QR branch locks and product/collection scope apply. GET `/api/v1/public/requests/R` using `Authorization: Bearer <request_token>` retrieves private status. POST same endpoint with `{action:"cancel",expected_revision}` cancels submitted/offered requests; `{action:"accept",expected_revision}` accepts the current unexpired quotation. A revised offer increments the revision. Acceptance records intent, not a payment or automatic order. Never include keys in URL or logs.

## Provisional commercial rules

Product requests do not reserve stock until merchant approval. Approval creates an inventory hold (60–3600 seconds) under the existing serialized transaction, respecting live holds, branch stock, weekly stock schedule, current published version and QR context. Only tracked compatible variants may be confirmed. Stock on hand is unchanged; cancel through the request engine to release the hold. Generic inventory release/consume is refused for commercial-linked holds. Expired holds no longer reduce available stock; the request response shows effective hold expiry separately from request state. Automated expiry reconciliation, conversion to order/consumption and post-confirmation guest cancellation are not implemented.

Booking requests reserve no time until merchant confirmation. Each explicit resource has capacity one; confirmed intervals cannot overlap. Adjacent intervals may coexist. Start must be at least 60 seconds in future; horizon 90 days; maximum interval seven days. No opening-hours/calendar rules, blackout dates, staff assignment, party-size capacity, room inventory, deposits or external synchronization. QR context is a hint, not proof of presence or a resource assignment. Merchant must choose resources accurately; alias resources can still represent the same real physical object. Confirmed bookings can be cancelled by merchant; guest cancellation after confirmation is not implemented.

Quote requests use a scoped published entry, bounded quantity and free-text requirements. Merchant sets positive integer minor-unit amount, supported currency, terms and expiry (1 minute to 30 days). Revised offers are preserved in append-only event history; only current revision may be accepted, before expiry. Existing offers remain independently trackable and acceptable until expiry even after catalogue withdrawal; future offers and confirmations require current publication and enabled mode. No guest counteroffer, negotiation chat, contractual signature, taxes, payment or order conversion. This provisional policy requires owner approval.

## Validation and limitations

172 automated tests (155 inherited + 17 new); 24 real loopback HTTP checks; JavaScript syntax verified. Migration upgrade from 0008 to 0009 and eight prior migration byte checks. Browser acceptance, hosted infrastructure, production security, rate limiting, retention and commercial policy remain open. Request discovery and inbox are bounded to 100 records; pagination and monitoring pending. Previous gaps remain open. No spend, production deployment or external system activation.
