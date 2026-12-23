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

## 5. Merchant MFA (included) and SSO (deferred) — IMPLEMENTED (Owner scope, 2026-12-23)
- Migration `0036_merchant_mfa.sql` (append-only; 0001–0035 unchanged): sealed TOTP seeds, hashed single-use recovery codes, immutable event log. PostgreSQL counterpart generated and pinned.
- RFC 6238 TOTP (SHA-1, 6 digits, 30 s, ±1 step). Seeds are AES-256-GCM sealed with `TCDC_MFA_CUSTODY` and per-user AAD; recovery codes (8) are stored only as SHA-256 digests.
- Routes: `POST /api/v1/auth/mfa/start` (session + current password), `/mfa/confirm` (valid code; returns recovery codes once), `/mfa/disable` (session + password + live code or recovery code). `POST /auth/login` accepts optional `code`; once a factor is confirmed the account cannot sign in without it. `GET /auth/account` reports `mfa.{enrolled,pending,required_for_role,recovery_codes_remaining}`.
- Replay fence and recovery-code consumption are the first statement of the same atomic D1 batch that issues the session; two concurrent logins with one code produce one session. Wrong codes share the per-account login rate limit (429). Password recovery does not bypass MFA. Cross-account enrol/confirm/disable denied.
- UI (`pcom-identity`): sign-in reveals an authenticator/recovery code field on `mfa_required`; a separate Two-step verification card handles setup, one-time recovery-code display, and disabling. 12 new messages + 5 error messages (en/fr/ar, unreviewed). A 401 for a wrong code no longer signs the user out (only `authentication_required` does).
- **Gap (stated plainly):** MFA is available to every merchant account and flagged `required_for_role` for owners/managers, but **enforcement for privileged accounts is not mandatory**: an owner may remain without a factor. Making it mandatory needs an Owner policy plus an enrolment-only restricted session so existing accounts are not locked out. SSO is deferred by Owner decision. TOTP key rotation and live seed re-sealing are not implemented.

## Implemented vs evidence-only (NEW-TDC-01–05)
| Item | Kind |
|---|---|
| Account verification/recovery, email abstraction (disabled default) | Implemented (0035) |
| Merchant TOTP MFA + recovery codes | Implemented (0036) |
| Recovery timing hardening (deferred delivery, equal-shape batch) | Implemented |
| Service scheduling concurrency/idempotency; oversell/negative-stock/tenant tests | Evidence-only (tests over existing code) |
| Route-parity audit | Documentation/analysis |
| Capacity groups, mobile service, merchant SSO, live email, Python-only route families | Not implemented; deferred or excluded |

## Status
IMPLEMENTED — VALIDATION PENDING external verification (see NEW-TDC-06/07). Overall: PARTIALLY COMPLETE.
