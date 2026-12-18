# FINAL-04C/05B — checkout and finance integration slice

D1 HTTP paths now cover personal storefront checkout quote, submission and recovery;
merchant checkout settings read, private checkout view and delivery/collection
progress; guest checkout view with contact and failure reason redaction; merchant
and guest finance views, offline declarations and legacy fulfilment configuration.
Existing finance HTML/JS is served unchanged. Checkout completion enables the
existing fulfilled transition. The delivery regression test exercises the HTTP
composition against original-schema Miniflare, including consent, scoped recovery,
redaction, failure, idempotency and balance limits.

Not complete: full PCOM registration/onboarding, checkout settings mutation,
storefront HTML and QR routing, catalogue authoring, inventory authoring, bookings,
quotations, governance, remaining frontend paths, browser validation for finance
and checkout, production Worker composition. Existing Python runtime remains
authoritative. No historical migration edits, production provisioning or cutover.
