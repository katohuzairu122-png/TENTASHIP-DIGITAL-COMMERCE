# TCDC-PUBLIC-ACCESS-01 — Official-domain public release gate

Status: **IMPLEMENTED IN DRAFT PR — NOT DEPLOYED OR ACTIVATED**.

## Scope
`public-production-v1` is a distinct Worker runtime mode for HTTPS `tentaship.uk`. It permits unauthenticated discovery, approved product/menu pages, tracking and existing free registration routes. Merchant authentication, merchant MFA, business membership and named institutional MFA are still enforced by their original D1 route handlers, not by the Cloudflare Access application.

The new ingress boundary checks the exact HTTPS hostname, Cloudflare connecting-IP presence for pseudonymous throttling and a same-origin `Origin` header on writes. The production D1/R2 namespace marker, dedicated secrets and DB schema checks are unchanged. Staging and restricted production still require Cloudflare Access assertions.

## Implementation checks
- `cloudflare/public-access.mjs`: fail-closed host, transport origin and request identity.
- `cloudflare/worker.mjs`: choose public-production mode explicitly, never by fallback.
- `cloudflare/rehearsal/application-core-d1.mjs`: public origin accepted, exact application session, tenant and institutional checks preserved. Homepage redirects to discovery.
- `cloudflare/rehearsal/storefront-qr-d1.mjs`: QR generation still accepts only `https://tentaship.uk`.
- `cloudflare/rehearsal/public-access.test.mjs`: anonymous browsing, mutation CSRF denial, tenant isolation and admin denial.
- `.github/workflows/local-acceptance.yml`: mandatory Node regression tests in the dependency-equipped CI matrix.

## Mandatory gates before public traffic
1. CI must pass on the PR head and reviewed merge commit. Confirm the new Node test actually ran rather than being skipped.
2. Independently review request routing, origin logic, tenant boundary and administrator MFA. Exercise real anonymous browser, POST registration, merchant MFA, wrong-tenant denial and institutional access denial.
3. Owner approves legally reviewed terms, privacy, retention and an active support contact channel. Current Help content is DRAFT; do not make it binding implicitly.
4. Produce new production-specific release pin, bundle checksum and asset inventory from the reviewed merge commit. Do not reuse the previous staging release pin for changed source.
5. Back up the existing production D1 and verify 46 migration receipts, protected namespace marker and private R2. No schema migration is needed in this PR.
6. Deploy the new Worker while the **existing owner-only Cloudflare Access application remains enabled**. Verify Worker version, bundle and D1/R2 bindings. Never disable or bypass Access before the public Worker is verified.
7. Activate public access in a separate recorded action, then independently verify public discovery, merchant signup, product publication, customer request, protected platform endpoints and security headers.
8. Keep payments, subscriptions and public R2 access disabled. Roll back using forward-fix with the existing MFA constraints.

## Explicit exclusions
No new billing routes, payments, loyalty integration, production data reset, external email, staged data transfer or access-policy widening in this PR. Retain independent `tentaship.com` and INFINICUS resources.

## Decision
Do not mark public launch complete until **all** gates are evidenced by owner sign-off and hosted acceptance. Keeping Cloudflare Access active while testing the new code prevents an unreviewed public opening.
