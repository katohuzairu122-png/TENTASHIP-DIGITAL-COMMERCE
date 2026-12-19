# STAGING-04 — live acceptance evidence and outstanding certification

Date: 2026-12-19. Restricted staging only. No release signature or production
promotion. Source fcca86ec11c75cfd3a9e0e5ccd5cb2b9d04245ac remains deployed at
100% on version 71154223-dcb8-4545-995a-9be7d16c2546. PR #41 evidence commit
1634a48c9cb82815d44efe9ffce7287e9f3150de passed all eight hosted workflows
including D1 50446036287 and browser 50446036319.

## Executed remote acceptance

Cloudflare read-back: dedicated exact-host Access policy (one approved email,
one-hour session), one custom domain, no workers.dev/preview URLs, zero cron
triggers, two encrypted secret binding names, correct D1/R2 bindings, private
R2, matching environment namespace, 33 migration receipts and zero FK violations.
Before testing, users/businesses/orders/institutional accounts were empty.

Three atomic D1 REST batches each inserted synthetic fixture rows and then
triggered one expected database rejection. Negative stock failed CHECK,
allocation modification failed immutable-allocation trigger, duplicate
reservation failed UNIQUE. Each test verified all scoped fixture rows absent
after failure. No fixture was committed. This is live database rollback and
constraint acceptance, not Worker transaction journey or load acceptance.
Time Travel bookmark retrieval succeeded; no restore was performed.

Local curl from the assistant container failed hostname resolution (not
evidence of edge denial). Added a credential-free external HTTP probe with
TLS verification and redirect inspection, and hosted workflow to run it.
The probe covers 10 paths, including direct asset paths, never follows login
redirects or submits credentials, and treats network errors as failures.
Hosted results pending; authenticated testing cannot be inferred.

## Owner browser acceptance — synthetic only

Use a private browser window. Open https://commerce-staging.tentaship.com/merchant/personal
and confirm the Access challenge. Authenticate using the approved email and
one-time PIN directly in the browser, not in chat. Check merchant personal
workspace, /merchant/orders, /platform, /platform/governance and static assets.
No application institutional identity exists yet; do not enroll a real one
before independent custody recovery approval. Create only a synthetic
merchant identity and business. Verify login, profile and branch, draft
catalogue, publication, stock, QR, eligible guest order/reservation, acceptance,
replay, cancellation and stock consistency. Report observed failures with
route and status, never tokens, passwords, OTPs or real customer data.
Separate merchant session and institutional authorization remain mandatory.

## Recovery certification gate

Current Time Travel bookmark availability is verified but no restore drill,
representative RPO/RTO measurement or independent encrypted MFA key escrow
has been completed. Do not restore over the serving staging database.
Use an explicitly authorized fresh recovery target, verify resource isolation,
33 receipts, integrity and checksums, invalidate restored credentials, keep
quarantine active, prove the source unchanged, measure recovery time and loss
and obtain the Owner's approval. No unquarantine or production data import.
RB-01 through RB-13 retain their existing open/conditional status.

## Disposition

STAGING-04 partial: configuration verified and remote constraint/rollback
probes passed; external HTTP denial workflow pending; authenticated end-to-end
transactions, real browser security, independent custody and managed recovery
remain blockers. Production NO-GO. No new cloud resources, deployment changes,
real data, secret rotations, production activation or public access changes.

## Owner access incident — STAGING-04B

Hosted unauthenticated HTTP acceptance passed 10/10 (run 50447270218);
all ten routes returned 302 to the expected Cloudflare Access issuer.
The Owner subsequently reported the application JSON staging_access_denied.
Access logs confirm two allowed one-time-PIN logins on 2026-12-19 at
05:11:59 and 05:12:52 UTC. Thus edge authentication succeeded; the Worker
rejected the application assertion. Exact rejection stage not yet known.
Added fallback to the signed CF_Authorization cookie only if assertion
header is absent; invalid headers cannot fall back. Identical RS256,
issuer, audience, identity, time and same-origin checks apply. Duplicate
cookies rejected. Added coarse X-TCDC-Access-Stage response header on
denial, never token or claim values. Regression tests added. Deployment
must preserve both existing secrets, private assets, alternate URL and
production locks. No claim of authenticated acceptance until Owner retest.

## Repeated owner denial after merged correction

Version 0255eebb-3634-47c5-8bbc-0086b134f86d (main b6c7a88e) active at 100%; latest Access OTP allowed, configured issuer, audience and host match. Exact rejection stage not yet observed. Expose only bounded diagnostic stage in existing 403 JSON, with finer issuer/audience, JWKS and signature stages. No authorization weakening. Hosted regression required before staging rollout. Authenticated acceptance remains open.
