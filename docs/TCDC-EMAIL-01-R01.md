# TCDC-EMAIL-01-R01 — Mandatory registration verification (provisional, local; nothing deployed)

## Why
Owner staging acceptance failed: registration created the account but skipped the verification step and went straight to business selection; no email arrived because the
test recipient was not on the staging Access allow-list, and the application never said so (delivery results were discarded).

## What changed
| Item | Implementation |
|---|---|
| 1. "Check your email" screen | `verifyGate` in `tcdc/static/pcom-identity.js`. Registration now signs in automatically and shows it before any business screen. Existing unverified accounts see the same screen at sign-in or reload. Nothing is deleted. |
| 2. Resend and correct | `POST /api/v1/auth/verify-email/request` (existing, now reports delivery) and new `POST /api/v1/auth/email/correct {new_email,password}`. Correction needs the live session AND the current password (re-checked inside the write batch), works only while unverified, supersedes the old link, keeps sessions/MFA/data, and is audited without storing either address (`account_email_changes`). Limits: 3 resends per account and 30 per origin per window; 3 corrections per window, 5 per day, 10 per origin; shares the sign-in attempt bucket (8) so it is no cheaper a password oracle than sign-in; account-wide challenge cap stays 6/day. A taken address answers `account_unavailable` exactly as registration does. |
| 3. Server-side enforcement | When email delivery is configured (`mailer.mode==='provider'`, or a mailer with `requireVerification:true`), `/api/v1/businesses/*` and `/api/v1/pcom/profiles` return `403 email_verification_required` for unverified accounts. Account, sign-in, verification, recovery, MFA, session and `/pcom/account` routes stay open so the holder can finish. Environments with no email provider are not locked out. |
| 4. Link confirmation | Opening `#verify=` shows a one-click "Confirm email address" step (kept deliberately explicit: no state change on page load); the original tab polls every 5 s and continues to business setup by itself; a tab with a live session continues directly; otherwise it asks to sign in. |
| 5. Existing unverified accounts | Same gate, same resend/correct tools, no data removal. |
| 6. Recovery acceptance | Tests: expired token refused, single use, all other sessions revoked, old password refused, MFA still required after reset, recovery code works, notice email sent, no password in any email. (Reset-without-MFA, session revocation and expiry were already implemented; they are now covered end-to-end.) |
| 7. Delivery diagnostics | Migration `0049_email_delivery.sql`: append-only `email_delivery_outcomes` (closed outcome code per account and purpose; **no address, token, provider text or secret**). Outcomes: `provider_accepted`, `blocked_recipient` (restricted-environment allow-list), `provider_rejected`, `provider_unavailable`, `withheld_limit` (budget/cap), `not_configured`, `send_failed`, `invalid_message`. The account holder sees their own latest state in `GET /api/v1/auth/account` → `verification_delivery.state` as plain words. Operators (named-MFA, `audit.read`) get aggregate counts at `GET /api/v1/platform/email-delivery` (7 days, no accounts). |

## Preserved
Restricted staging recipient allow-list (unchanged; a blocked recipient never reaches the provider and is now *explained*), MFA, session policy, tenant isolation, publication approval, production configuration, release gates (all open).

## Evidence (local, synthetic)
- `email-verification-gate.test.mjs`: 9 tests (gate, no-gate where unconfigured, diagnostics, resend, correction, duplicate address, existing account, operator route auth, recovery acceptance).
- `email-verification-browser.test.mjs` (`TCDC_D1_BROWSER=1`): Chromium, desktop 1280×800 and mobile 390×844 — register, Check your email, wrong address corrected, link opened in second tab, first tab continues to My businesses, no horizontal overflow; blocked recipient explained.
- Existing recovery/Resend/security suites unchanged and green.

## Staging acceptance procedure (Owner or authorised pipeline; not executed)
Prerequisite: migration 0049 pinned and applied to staging first (ledger 47 → 49 together with 0048 if promotions ship in the same release; coordinated re-pin required), then Worker deploy through the protected pipeline.
1. Add the approved test address to the staging Access allow-list (Owner action; this change does not alter it).
2. Desktop and phone: register with that address → "Check your email" screen appears; email arrives; open link → the waiting screen continues to *My businesses*.
3. Register with an address NOT on the allow-list → screen explains it is not approved (no email expected). Correct it with your password to the approved address → email arrives.
4. Without confirming, call a business route (or reload) → still on the gate; `403 email_verification_required` from the API.
5. Forgot password → link → new password → old sessions signed out → sign-in still asks for the authenticator code.
6. Record outcomes only; never record addresses or tokens.

## Limits
Delivery is "accepted by the provider", not "reached the inbox"; no bounce handling. The gate is enforced by the Worker route table only when email delivery is active; the Python fallback is unchanged. fr/ar strings unreviewed. Public onboarding and production remain NO-GO; pipelines are still pinned to 47 receipts and must be re-pinned (0048, 0049) before staging use.
