# NEW-TDC-04 — Account security and recovery (provisional)

## Scope
Email verification, forgotten-password reset, email delivery abstraction. Migration `0035_account_recovery.sql` (hash-pinned in `docs/IPT-MIGRATION-EXTENSIONS.json`; PostgreSQL counterpart compiled and pinned). Migrations 0001–0034 unchanged.

## Endpoints (Worker core)
| Route | Auth | Purpose |
|---|---|---|
| `GET /api/v1/auth/account` | session | email and `email_verified` |
| `POST /api/v1/auth/verify-email/request` | session | issue a verification link (3/15 min per account) |
| `POST /api/v1/auth/verify-email/confirm` `{token}` | none (secret) | consume link, mark verified |
| `POST /api/v1/auth/recovery/request` `{email}` | none | always `200 {status:accepted}`; mail only for real accounts |
| `POST /api/v1/auth/recovery/reset` `{token,new_password}` | none (secret) | set password, revoke every session, close open challenges |

## Controls
- 256-bit random secrets, SHA-256 at rest, single use, superseded by newer requests, expiry 24 h (verify) / 30 min (reset).
- Effects and consumption are one D1 batch; a racing duplicate loses. A foreign or wrong-purpose token closes nothing.
- Enumeration: identical response for known/unknown/unverified addresses; rate limits keyed by address digest apply equally. Residual: the known-account path performs two extra writes, so a precise timing side channel is not eliminated (documented limitation; mitigated by per-IP/address limits).
- Links place the secret in the URL fragment (`/merchant/personal#recover=…`), never sent to the server or access logs; the page moves it to memory and clears the address bar. Verification links require an explicit button click.
- Reset also marks the mailbox verified (control of the address was demonstrated) and revokes all sessions (pre-registration hijack defence).
- `account_security_events` is append-only (triggers) and carries no secrets; offline restore closes all open challenges.

## Delivery abstraction (`email-d1.mjs`)
`disabledMailer` (default; nothing leaves the process), `syntheticMailer` (in-memory, tests), `cloudflareMailer` (Email Service binding). The Worker builds the provider adapter only when `TCDC_EMAIL_MODE=cloudflare` **and** `EMAIL` binding, `TCDC_EMAIL_FROM` and an https `TCDC_PUBLIC_ORIGIN` exist; none is committed. The provider adapter is NOT ACTIVATED and was not exercised against the live service; its call shape follows the Cloudflare Email Service Workers-binding documentation and must be verified at activation.

## Evidence
`account-recovery.test.mjs` (7 tests), `account-recovery-browser.test.mjs` (19 assertions on Chromium, Firefox, WebKit), localization coverage (324 messages, 0 untranslated), PostgreSQL 16 schema apply and immutability check on a disposable local cluster.

## Not done / Owner decisions
Live provider and domain (OD-02/OD-04), sender policy, retention of security events (OD-07), MFA/SSO, fr/ar native review, hosted PostgreSQL runtime parity for these routes, independent security review. Production remains NO-GO.
