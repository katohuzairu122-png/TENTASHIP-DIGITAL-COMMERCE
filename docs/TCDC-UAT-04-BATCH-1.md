# TCDC-UAT-04 Batch 1 — session persistence, compact navigation, locations (provisional)

Baseline: `main@17f8563`. Scope: 04A, 04C, 04E only. Remaining stages are planned batches (see roadmap in the completion report); nothing in them is implemented here.

## 04A findings
- Root cause of sign-in loss on refresh: the merchant bearer token lived only in a script variable (by design, no browser storage of credentials).
- Cloudflare Access and application authentication are independent. When the Access session lapses, API calls are redirected cross-origin and `fetch` rejects with "Failed to fetch" (seen on the Locations screen). The UI now reports this as `network_unreachable` with a plain message.
## 04A design
- `Set-Cookie` on full-session login only: HttpOnly, SameSite=Strict, Max-Age = remaining server lifetime, `__Host-` + Secure + Path=/ over https; loopback fallback name `tcdc_session`, Path=/api.
- `POST /api/v1/auth/session/resume` + custom header (not sendable by cross-site forms/images); returns `{access_token, expires_at}` of the existing session. Lifetime is never extended. MFA proof is not re-minted; the existing session already carried it.
- Revocation: logout, revoke-all, password change clear the cookie; server rows are deleted as before; expired rows cannot resume.
- Residual risk: script injection could call resume (it could equally use the in-memory token). CSP/escaping controls are unchanged. Sliding renewal / absolute lifetime needs Owner policy and a migration; not implemented.
## 04C / 04E
- Phone navigation: wrapping, non-sticky, 44 px targets. Locations: kind labels in plain language, country list with time-zone derived choices, name field with autofill suppression, default location shown as "Main location", footer wording updated (no stale "local prototype").
## Verification
`cloudflare/rehearsal/session-resume.test.mjs` (5 tests), `scripts/uat04_batch1_run.sh` (30 checks per browser at 360 and 1280 px). Run results are recorded in the completion report.
