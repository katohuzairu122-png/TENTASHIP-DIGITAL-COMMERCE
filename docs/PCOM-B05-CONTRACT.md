# PCOM-B05 — Commercial Transactions contract (v0.35.0)

Scope: synthetic, loopback-only implementation of PCOM-11, PCOM-12 (offline payment selection only), PCOM-13 (zero additional fee collection and delivery). No Owner payment, tax, pricing, infrastructure, deployment, real data or legal authorization is inferred. All RB gates remain open. Payment provider credentials and traffic prohibited.

## Authoritative records
- Existing `commerce_orders`, `commerce_order_events`, inventory allocations, stock reservations, compensation and offline finance journals remain authoritative.
- Migration 0025 introduces `pcom_checkout_settings`, immutable `pcom_checkout_orders`, revisioned `pcom_fulfilment_progress` and immutable `pcom_fulfilment_events`.
- A B04 permanently bound catalogue must use consent-bound checkout, even when checkout settings have not been configured. Unbound legacy catalogues retain their prior local workflow. Existing committed legacy requests can still be read; pre-existing reservation conversion into the bound catalogue is denied until a consent-aware conversion design exists.
- Owner configures local cash collection/delivery independently; default off. Ordering opt-in, publication, entitlement and institutional eligibility controls also apply. Managers can read settings, not change them. Revocation prevents new transactions, not access to historical order evidence.
- Quote is based on the current published snapshot, one currency, product lines only, valid variants and quantity rules. Explicit consent must include settings revision, publication version, lines, exact integer minor-unit amount, currency and payment method. Submission recalculates inside BEGIN IMMEDIATE and compares; no implicit stock reservation. Local checkout deliberately supports zero additional charge only; a seller requiring delivery fees or tax calculations must not use this local checkout for real commerce. Payment methods cash_on_collection and cash_on_delivery only. MTN and Airtel integrations remain disabled.
- Guest name, international-format phone and delivery destination (delivery only) are bounded and validated. No merchant residential address collected or disclosed. Guest and public responses omit these contact fields; authenticated owner/manager of the correct tenant can read. No third-party delivery or external message sent. Contact metadata is currently plaintext synthetic data in immutable checkout record; production encryption, retention, erasure and disclosure design still required.
- Request token hashed in database, 256-bit secret, exact payload fingerprint binds consent and declared contact. Replay returns same order; changed payload conflicts. Guest recovery by bearer secret and merchant ID; no secret in URL. Browser stores tracking secret in sessionStorage; private pending contact fields remain in memory, not sessionStorage. Recover a committed order after reload, or re-enter the same details with same secret if no commit is found. No guarantee of recovery if browser storage is cleared. Version-scoped session state and independent tracking page remain inherited.
- Atomic creation of order, consent, fulfilment mode, progress and events. Existing order acceptance allocates stock atomically; compensation for accepted but unstarted order with no finance event restores eligible stock; rejects/cancels synchronize fulfilment. Consent cannot be amended or overridden via legacy finance mode endpoint. Cancel and submit a new request to change terms. Receipt declarations reuse existing finance ledger; no automatic receipt on handover, no transfer of funds, no verified settlement. Fulfilment progression pending -> ready -> completed (collection) or pending -> ready -> dispatched -> completed (delivery). Order must be ready for fulfilment updates and completed handover before order fulfilled. Fulfilment confirmation is merchant declaration, not courier or customer proof. Post-start cancellation/refund, variable fees, COD remittance, tracking ETA, tax, external messaging and production processing unresolved.

## Local routes
- GET /shop/{business_id}/checkout
- POST /api/v1/public/pcom/storefront/{business_id}/quote
- POST /api/v1/public/pcom/storefront/{business_id}/orders
- POST /api/v1/public/pcom/storefront/{business_id}/recover (bearer tracking secret)
- GET /api/v1/public/orders/{order_id}/pcom-checkout (bearer tracking secret)
- GET/PUT /api/v1/businesses/{business_id}/pcom/checkout
- GET/POST /api/v1/businesses/{business_id}/orders/{order_id}/pcom-checkout
- Existing order transition, cancellation/compensation, offline receipt and refund routes.

## Acceptance boundaries
Browser acceptance requires authorized environment; no claim of WCAG, real payments or production readiness. Current local HTTP includes cumulative B02–B05 paths. No separate repository import until visibility and source hygiene confirmed.
