# TCDC Access lifetime alignment (2026-12-27)

**Owner decision:** align Commerce restricted Cloudflare Access application and matching allow policy to 24h, with a maximum signed application JWT duration of exactly 86400 seconds for staging and restricted-production modes. Application merchant/operator sessions, reauthentication and MFA are independent and unchanged. Public production boundary unchanged. This is a longer external authentication session, increasing exposure if a valid token is stolen; signature, issuer, audience, identity, expiry, clock skew, not-before, CSRF and named MFA controls all remain enforced.

## Observed evidence
- Protected staging deploy run 52129091152 succeeded; redacted artifact 17984021613. Pinned source 5971cbe, Worker 5cd7e0bd-b41b-4f12-b0b1-7d61f9852aac (100%), 47 migration receipts, four profiles, two MFA factors, zero FK violations; backup 134 tables / 286 rows verified. No migration reapplied; production unchanged.
- Owner authenticated browser reported `staging_access_denied`, stage `lifetime`. Worker previously required `exp-iat <= 3600`. Cloudflare Access staging application 1h, existing single named-email allow policy 24h (policy duration overrides application default); production application and policy both 1h. This is a confirmed configuration mismatch consistent with the reported refusal; no actual JWT was collected or exposed.

## Required staged rollout
1. Review code and exact-head hosted CI; stage pins-only change from the verified merge commit, then run protected verify-only and staging deploy. Preserve 47 receipts and existing MFA/profile counts. No direct Worker uploads.
2. Align existing staging Access app and its one allow policy to 24h, retaining all rules, policy IDs, host, audience, issuer, and bypass restrictions. No changes to production or other apps. Require fresh Access login; test a valid signed token with the approved identity, reject expired/overlong/wrong-audience/wrong-issuer/wrong-identity/tampered tokens, unauthenticated probes, merchant MFA and authenticated application flows. Record redacted evidence, never any tokens or private emails. No activation of pilot email unless separately configured and approved.
3. Production remains restricted and at its current 1h app/policy until a separately approved, reviewed production release containing this source passes all mandatory production gates. Align only the production app and matching policy as part of that coordinated release; do not open public Access or alter application MFA. Keep tentaship.uk, USD 0 budget, offline payments and controlled pilot.

No migration, secret, paid resource, activation or production configuration changed by this source PR. Hosted verification remains pending until complete.
