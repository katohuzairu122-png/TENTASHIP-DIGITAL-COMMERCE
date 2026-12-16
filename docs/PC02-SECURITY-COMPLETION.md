# TCDC-PC-02 — Identity, authentication and security hardening

INFINICUS LLC | Candidate v0.22.0 | Local synthetic-data rehearsal | Production NO-GO.

## Delivered

- Additive migration `0015_identity_security.sql`: verification state, hashed single-use identity challenges and staff invitations. No existing user, session or membership record overwritten on migration.
- Trusted local CLI issues 15-minute verification and recovery challenges. Issuance is not an HTTP endpoint. Recovery requires a previously confirmed local verification, replaces the password hash, invalidates all sessions and unused challenges. Login checks the current password hash in the same transaction as session creation, closing a password-reset race. Invalid Unicode surrogate credentials are rejected before encoding.
- New session status, rotation (same expiration), revoke-all endpoints. New operations check session authority inside the relevant transaction. Existing sessions are one-hour bearer credentials; no persistent browser storage in the new page.
- Owner-issued invitations (24 hours, up to 100 active pending per tenant), recipient email matching, verified local parties, branch foreign key, preview, explicit acceptance, reissue invalidation, owner revocation and audit. No existing membership replacement. Invitation lists omit secrets. Legacy direct grant still available in local environments, so consent is not mandatory platform-wide.
- `/account-security` page and merchant staff invitation controls; JS syntax and HTTP asset serving verified, browser execution not certified.
- Trusted OS-only institutional credential rotation preserving role and atomically revoking the old credential. This is not MFA; existing administrator bearer credential scheme remains.
- Backup rehearsal consumes all outstanding identity challenges and revokes pending invitations in the restored copy without changing the source.

## HTTP contract

All JSON POST routes require application/json and max 16 KiB. Bearer auth where specified; no secrets in URLs. Existing responses are preserved.

| Route | Method | Auth / purpose |
|---|---|---|
| `/api/v1/auth/security` | GET | Session; local verification status and active session count |
| `/api/v1/auth/verification/confirm` | POST | Challenge in body; local verification only |
| `/api/v1/auth/recovery/confirm` | POST | Challenge and new password; local recovery |
| `/api/v1/auth/sessions/rotate` | POST | Session; replace current token without extending expiry |
| `/api/v1/auth/sessions/revoke-all` | POST | Session; invalidate account sessions and recovery challenges |
| `/api/v1/businesses/{id}/invitations` | GET/POST | Owner; create/list (creation requires local verification) |
| `/api/v1/businesses/{id}/invitations/{id}` | DELETE | Owner; revoke pending invitation |
| `/api/v1/auth/invitations/preview` | POST | Matching locally verified recipient; preview immutable scope |
| `/api/v1/auth/invitations/accept` | POST | Matching locally verified recipient; atomically accept |

## Decision and remaining gaps

PC-02A verification foundation only: real email delivery, address ownership assurance, verification enforcement, email changes and production enumeration-resistant challenge request workflow are not implemented. PC-02B recovery/session foundation: no public recovery request, password breach screening, production cookie/CSRF strategy or broad session recheck for all inherited in-flight writes. PC-02C invitations implemented locally; direct grants remain, staff order processing not enabled. PC-02D local admin rotation only: MFA/SSO, identity proof and delegated permissions unresolved. PC-02E targeted regression and HTTP checks, not independent penetration testing. Real browser certification remains outstanding.

Provisional 15-minute challenges, 24-hour invites, max 100 active invitations, manual local delivery and legacy access exception require review. Retention/cleanup of historical challenge and invitation records, account security notifications and provider integration require future work. No production activation, paid infrastructure or existing Tentaship changes. RB-02 and RB-10 remain open.

Validation evidence: `pc02-regression.txt`, `pc02-http.txt`, `pc02-security-tests.txt`, `pc02-initial-regression.txt`. Initial inherited run failed one stale migration count assertion (expected 13 after removal of final migration, now 14); adjusted expectation only, no relaxation of readiness guard. Other inherited exact migration counts updated from 14 to 15. Historical migration files unchanged.
