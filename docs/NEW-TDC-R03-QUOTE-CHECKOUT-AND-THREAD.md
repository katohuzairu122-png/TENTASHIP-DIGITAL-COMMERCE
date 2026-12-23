# NEW-TDC-R03 — Accepted-quotation checkout and request conversation (provisional local baseline)

Closes two R02 gaps. Migration 0038 is the only schema change (0001–0037 unchanged; 0038 hash-pinned; PostgreSQL counterpart compiled). No deployment, remote migration, payment or provider action. Production NO-GO.

## 1. Worker-native accepted-quotation checkout
`POST /api/v1/public/requests/{id}/conversion/checkout` (guest tracking key as bearer). Mirrors the Python reference `Transactions.quote_checkout` for catalogues **bound to a personal storefront**.
- Preview `{mode[,zone_code]}` returns the current estimate and terms (settings revision, cash method, currency, total including any flat delivery fee). Commit requires `expected_revision`, explicit `consent` equal to the current terms, name, E.164 phone and (delivery) address.
- One atomic batch creates a single ordinary `submitted` order, the private checkout record, pending fulfilment, zone agreement (if any), the immutable conversion record, completes the request and records a history event. Settings, zone and fee revisions and every request/catalogue/licence/pause gate are re-checked inside the order-creating statement. Merchant must still accept the order; no stock is allocated and no payment is taken. Idempotent for the identical payload; a changed payload conflicts. Contact data exists only in the private checkout table (not in events, snapshots or guest responses).
- The ordinary conversion path still refuses bound storefronts (consent controls unchanged). Product-only, single-variant lines, same limits as quote requests.
- Customer UI: "Complete your order request" form appears after the offer is accepted when a collection or delivery mode is available.
- Limits: delivery with configured zones is not offered in the customer UI because the zone list is not public (flat-fee delivery and collection are); service/mobile quotes and QR-scoped checkout remain unsupported.

## 2. Request conversation
`GET/POST /api/v1/public/requests/{id}/messages` (guest key) and `/api/v1/businesses/{b}/commercial-requests/{id}/messages` (owner/manager). Table `request_messages`: immutable (update/delete trigger-blocked), 1–500 chars without control characters, 50 per request (trigger), idempotent by a 32-hex `message_key`, writable only while the request is submitted/offered/accepted and requests are not paused; history stays readable. Messages never change request state or revision, so they cannot fence offers or consent. Guest writes are rate-limited; keys are not exposed. Cross-tenant and wrong-key access returns 404.
- Limits: no unread indicator or push (manual refresh); text only; no contact details are collected; not a support channel or legal record.

## Evidence (local)
`menu-storefront.test.mjs` (3 tests: checkout collection + delivery fee, manipulated total, stale revision, wrong key, idempotency, no contact leakage, thread immutability/cap/isolation/closed requests); `scripts/r02/run_checkout.sh` and `run.sh` on chromium/firefox/webkit. PostgreSQL schema compile and acceptance pins updated (38 migrations, 110 tables, 92 triggers).
