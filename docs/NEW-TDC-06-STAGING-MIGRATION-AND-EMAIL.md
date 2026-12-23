# NEW-TDC-06 — Staging migration 0035–0036 and Cloudflare email configuration (prepared, NOT executed)

Nothing here was run against a remote database, account or provider.

## Migrations 0035 and 0036
- 0035 `account_recovery`: account_verifications, account_challenges, account_security_events (append-only). 0036 `merchant_mfa`: merchant_mfa_factors, merchant_mfa_recovery_codes, merchant_mfa_events (append-only). Both additive; no existing table altered.
- Local rehearsal evidence: `cloudflare/rehearsal/upgrade-0035-0036.test.mjs` upgrades a 0034 database holding a synthetic account and live session; accounts, hashes and sessions are unchanged, foreign keys check clean, the account signs in without MFA. `d1-runtime.test.mjs` verifies 36 sequential hashed migrations and idempotent re-apply. PostgreSQL counterparts: 36, `ipt02_compile_schema.py --check`.
- Order of operations for the Owner-authorized staging run (not authorized yet): back up staging D1 export; apply 0035 then 0036 in order with the repository's migration tool; confirm `schema_migrations` count 36 and hashes against `docs/IPT-MIGRATION-EXTENSIONS.json`; only then deploy the Worker (the new Worker requires 0036 and fails closed on login without it). Rollback: restore the D1 export; migrations are additive so the previous Worker version also runs against the upgraded schema except for login (previous Worker ignores the MFA tables, which would let an MFA-enrolled account in without a code — so never roll the Worker back without removing enrolment).

## Email delivery (Cloudflare Email Service) — configuration to prepare, left disabled
Worker settings required only when the Owner authorizes delivery: `TCDC_EMAIL_MODE=cloudflare`, a `send_email` binding named `EMAIL`, `TCDC_EMAIL_FROM` (a sender on an onboarded domain), `TCDC_PUBLIC_ORIGIN` (https). Absent any of these the Worker keeps the disabled mailer. Verification procedure after authorization: create two synthetic staging accounts, request verification and recovery, confirm delivery to a controlled inbox, confirm link single use/expiry, confirm the fragment secret never appears in Worker logs.

## MFA key custody
Merchant TOTP seeds are sealed with AES-256-GCM using the existing `TCDC_MFA_CUSTODY` Worker secret with a distinct AAD (`TCDC:merchant:totp:v1:<user>`). The same secret also seals institutional factors (different AAD). Rotating the secret invalidates sealed seeds; live rotation is not implemented.

## Exposed staging credential
A staging account password was pasted into chat earlier. It must be treated as exposed: rotate it (change password in the staging console or revoke all sessions) before any staging use. This agent did not use it.
