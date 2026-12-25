# TCDC-UAT-04 Batch 2 and session policy (provisional, local)

Status: IMPLEMENTED — VALIDATION PENDING on hosted CI. No staging, DNS, payment or remote migration action.

## Session policy (migration 0044)
| Rule | Implementation |
|---|---|
| Eight-hour maximum | `session_lifetimes.absolute_expires_at = started_at + 28800` (CHECK-bounded); sliding is capped at it |
| One-hour inactivity | `sessions.expires_at` stays the idle deadline; activity re-arms it to now+3600 at most every 5 min (effective 55–60 min) |
| Renewal | Automatic and bounded by activity; there is no way to extend past eight hours without signing in again (MFA proof still required) |
| Revocation | logout, revoke-all, password change delete the session; a delete trigger removes the lifetime row even where FK enforcement is off |
| Sensitive operations | `POST /auth/session/reauthenticate` confirms the password for this session only; valid 10 minutes; required for revoke-all and location retirement; password change and MFA removal already require the password |
| Separation | institutional (platform) credentials and the MFA login-proof trigger are untouched |

Limits: pre-0044 sessions have no lifetime row and are never extended; Cloudflare Access expiry is independent; the Python fallback does not apply the policy.

## Batch 2
- 04D: compact searchable stock list (name, picture, available, status chip). Adjustment and the availability schedule open on request. The server still refuses negative stock.
- 04F: country-code selector, digits-only number, explicit consent before capturing the device position, pin removable. Only free `wa.me` and Maps links.
- 04G: All/New/Confirmed/Processing/Completed/Cancelled filters with counts. A 30-second refresh runs only on the visible, idle Orders tab. The made-to-order control is hidden unless such orders exist.
- 04H: Needs reply / History filters with counts over the existing unified inbox (no read-receipt store).

## Evidence (local)
Node rehearsal 132 pass / 0 fail; session-policy tests 5/5; `scripts/uat04_batch2_run.sh` in Chromium, Firefox, WebKit; `scripts/final_run.sh` 55/55 Chromium. Physical devices, hosted CI and Access-expiry behaviour NOT run.
