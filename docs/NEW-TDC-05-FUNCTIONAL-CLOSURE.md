# NEW-TDC-05 — Functional closure (provisional, Owner-authorized 2026-12-23)

Scope: close or explicitly scope out the five functional gaps from the NEW-TDC-01 register. Cloudflare Workers/D1/R2 only; no provider, deployment, migration or spend.

## 1. Python–Worker reconciliation audit
Method: static route-literal inventory of `tcdc/*.py` (reference engine) against `cloudflare/worker.mjs` and `rehearsal/*-d1.mjs` (authoritative runtime), then a live probe of 43 reference routes against the Worker test fixture (owner session). Heuristic; not proof of behavioural parity.
- Reference literals: 58. Worker literals: 22. Shared: 12.
- Worker-native and exercised: auth (register/login/logout/password/account/verify/recovery), overview, qr (list), pcom (profile), privacy-cases, inventory (branch list, sweep), orders list, commercial-requests list, public storefront commerce, attendance, native service scheduling, media.
- Reference-only (Worker returned 404 `not_found` in the probe): auth invitations/verification-confirm/recovery-confirm/sessions-rotate/security; invitations; analytics; licence; subscription; pcom/locations; industry-packages; storefront design; image-by-id; expiry-jobs (405); integrations keys/webhooks/events/pos-sync; global locales; platform audit-page/policy-drafts/incidents (401 without platform credential); public order/request tracking; qr by id; alerts; entitlement; health/ready.
- Disposition: these are **not** implemented in the Worker. Each is a reference-engine capability that is outside the restricted-staging MVP surface. They are recorded as **scoped out of the Worker MVP, pending Owner ratification** (not as approved exclusions). Native implementation would be a separate authorized block per route family. Production NO-GO is unchanged; this is the main remaining functional gap.

## 2. Capacity-group scheduling and mobile service mode
Decision: **excluded from the MVP and remain fail-closed** server- and UI-side (shared-capacity groups and `mobile` mode return a refusal natively). Implementing cross-resource capacity requires an approved capacity policy (OD-level) and migration-0030 semantics already exist only in the Python reference. No code change.

## 3. Email delivery activation
**Not activated.** `cloudflareMailer` is unverified against the live service. Activation needs Owner authorization of a sending domain and a `send_email` binding. Unchanged: disabled by default, synthetic only.

## 4. Recovery timing side channel — remediated
Before: a known address ran a database batch and awaited provider delivery; an unknown address returned immediately, so response time revealed account existence.
Now (`account-recovery-d1.mjs`, `application-core-d1.mjs`, `worker.mjs`): unknown addresses run an equal-shape no-op batch; delivery is handed to `ctx.waitUntil` (via the new optional `defer` hook) so provider latency never reaches the response. Without a hook (tests/local) delivery is awaited as before. Responses were already identical. Test: `recovery timing: delivery is deferred past the response and unknown addresses never reach the mailer` (blocked provider does not delay the response; unknown writes nothing).
Residual: the known path still performs one write batch versus a no-op batch (small difference); this is reduced, not proven constant-time. Rate limits (per IP and per address, shared by known/unknown) are unchanged.

## 5. Merchant MFA/SSO scope
**Excluded from the MVP.** Merchant accounts use password + hashed bearer sessions; email verification and recovery exist. MFA/SSO for merchants is a post-MVP decision (Owner, with OD-07). Institutional named MFA (IPT-04) is unaffected. No code change.

## Status
Items 2, 3, 5: scope decisions recorded, no code. Item 4: IMPLEMENTED, tested locally. Item 1: audit complete; gap register above is open. Overall: PARTIALLY COMPLETE.
