# TCDC-EMAIL-01 — Resend account email (provisional; nothing deployed or enabled)

Status: IMPLEMENTED — VALIDATION PENDING (local + hosted CI). Staging and production are NOT changed. The provider is OFF unless the Owner enables it per environment.

## What it does
| Flow | Behaviour |
|---|---|
| Registration (`/auth/register`, `/pcom/register`) | After the account exists, one verification email is scheduled (`waitUntil`). Any email, budget or limiter problem is swallowed: the registration response never changes. |
| Verify-email request (signed in) | Unchanged contract; when the daily/monthly budget or per-account cap is exhausted it returns `503 email_temporarily_unavailable` (plain-language message, translated). |
| Recovery request | Still enumeration-safe: always `{status:'accepted'}`, same batch shape, 150 ms floor, delivery deferred. An exhausted budget or per-account cap silently takes the unknown-address path (no mail, same response). |
| Password reset | Existing token flow; afterwards a notice "password was reset" is sent. Sessions are ended as before. |
| Password change | Notice sent only after the change succeeded. |
| MFA turned off / new recovery codes | Notice sent only after success. MFA is never bypassed by email recovery (tested). |

Notices contain no token, no code, no password and no action link; they say "if this was not you, reset your password at /merchant/personal" and that Tentaship never asks for a password, code or recovery code by email.

## Mailer (`cloudflare/rehearsal/resend-email-d1.mjs`)
- Fixed endpoint `https://api.resend.com/emails`, fixed sender `Tentaship Commerce <accounts@mail.tentaship.uk>`, `redirect:'manual'`, 4 s timeout (AbortController), one retry on timeout/5xx with the same `Idempotency-Key`, no retry on 429/4xx, 401/403 opens a 5-minute circuit, 5 consecutive failures open a 1-minute circuit.
- **Plain text only** (no `html`, no `headers`, no attachments, no cc/bcc), so there is no tracking pixel or rewritten link. Resend tracking is a per-domain setting: the Owner must confirm Open Tracking and Click Tracking are OFF for `mail.tentaship.uk` (see checklist). Secrets stay in the URL fragment (`#verify=` / `#recover=`), as before.
- The key is read only from the Worker secret `TCDC_RESEND_API_KEY`, validated by shape (`re_…`), used only in the `Authorization` header; it never appears in logs, errors, results, responses, URLs or Git (tested, plus a repository scan).
- Recipient addresses are validated (no CR/LF, commas, angle brackets). In staging and restricted production the recipient must also be in the Access allow-list.
- Misconfiguration (wrong origin/sender/runtime, missing or malformed key) throws at start-up and the Worker falls back to the disabled mailer — the site keeps working, recovery email is simply unavailable. Logs carry only `{event,purpose,reason,status}` — never an address, token or key.

## Budgets and abuse prevention (`email-budget-d1.mjs`; no migration)
Durable counters reuse the immutable `account_security_events` rows (written when a verification/recovery challenge is issued with `delivery='provider'`). Resend free plan as reported by the connected account: **100/day, 3,000/month, 10 requests/second** — verify against your own account.
| Kind | Daily cap | Monthly cap |
|---|---|---|
| Security notices | 40 | 2,000 |
| Verification | 60 | 2,400 |
| Recovery | 80 | 2,700 |
Priority: recovery > verification > notices (notices stop first). Per account: at most 6 challenge emails per 24 h. Notices also pass limiters (1 per kind per account per 15 min; 10 per 15 min platform-wide). Notices have no event row (the event CHECK of migration 0035 is frozen), so their daily bound is the limiter plus the provider's own 429, which is not retried. Caps are application-level safety, not billing controls; the Resend 429 is the final stop. Migration 0048 (extending the event list) is an optional, unapproved improvement.

## Configuration (Owner)
Repository variable (per GitHub Environment): `TCDC_RESEND_EMAIL_ENABLED` = `true` to enable; unset/`false` = off. Non-secret Worker vars the generator then writes: `TCDC_EMAIL_MODE=resend`, `TCDC_EMAIL_FROM`, `TCDC_PUBLIC_ORIGIN` (staging `https://commerce-staging.tentaship.com`, production `https://tentaship.uk`). It refuses to combine with `TCDC_PILOT_EMAIL_ENABLED`.
Worker secret (set by the Owner, NOT via Git/workflow): `TCDC_RESEND_API_KEY` — **a different key for staging and production**, each restricted to sending from `mail.tentaship.uk`.
```bash
npx wrangler secret put TCDC_RESEND_API_KEY --name tentaship-commerce-staging      # staging key
npx wrangler secret put TCDC_RESEND_API_KEY --name tentaship-commerce-production   # production key (separate)
```
The pipelines list secret names before and after deployment; they now also **refuse to deploy with the flag on when the Worker has no `TCDC_RESEND_API_KEY`**, and verify the three variables in the dry run.

## Owner checklist before enabling
1. In the Resend account that owns `mail.tentaship.uk`: domain status Verified (SPF, DKIM, DMARC), **Open Tracking OFF, Click Tracking OFF**, two separate sending-only keys (staging, production). *The Resend account connected to the agent lists only `echo-grid.uk` and `infini-cus.com`; `mail.tentaship.uk` could not be verified from here.*
2. Cloudflare Email Routing for inbound mail is untouched (nothing here edits DNS). Confirm MX/SPF records for `mail.tentaship.uk` do not collide with the root-domain routing records.
3. Add the staging secret, set `TCDC_RESEND_EMAIL_ENABLED=true` on the `staging` Environment only, deploy staging, then run the staging acceptance below.
4. Production only after staging acceptance and explicit approval: add the production secret, set the variable on the `production` Environment, deploy through the protected pipeline.
Rollback: set the variable to `false` (or unset) and redeploy; delete the secret if the key is suspected exposed. No migration, so no data rollback.

## Staging acceptance (synthetic, Owner-operated)
Register a synthetic account whose address is in the staging Access allow-list → verification mail arrives, link verifies. Request recovery for the same and for an unknown address → identical responses, mail only for the known one. Reset password → notice arrives, old sessions end, MFA still required. Change password, regenerate recovery codes, turn MFA off → one notice each. Confirm no tracking redirect in links, sender is `accounts@mail.tentaship.uk`, and the Resend log shows no other recipients.

## Known limits
Delivery is "accepted by Resend", not "inbox delivered" (no webhook/bounce handling; none is claimed). Suppression/bounce feedback loops, a verified-email requirement before sensitive actions, and a notice for failed logins are not implemented. Email text is English only. Preview of real inbox rendering and spam placement is unverified. Production remains NO-GO until the release gates pass.
