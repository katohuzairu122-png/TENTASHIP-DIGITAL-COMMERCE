# FINAL-04B/05 — partial route and frontend connectivity

The isolated test composition now serves the existing merchant orders and
guest tracking HTML/JS/CSS without rewriting them. Original API paths cover
merchant login/register/logout, store estimates and order submission, scoped
merchant order reads and transitions, guest tracking, cancellation and alerts.
Nested strict JSON validates duplicate keys and bounded sizes; unknown paths
fail closed. Added real loopback HTTP acceptance and a Chromium exercise of the
existing pages against D1 in the existing browser workflow.

Remaining: PCOM onboarding and checkout/progress HTTP, QR/storefront rendering,
catalogue and inventory authoring, bookings, finance, broader governance,
staff preparation, unsupported domain commands, and a production Workers
composition. Python remains the authoritative application. No deployment or
production resource changes. The test runtime must never be exposed publicly.
