# TCDC-ADMIN-MANAGEMENT-01 — Founding owner access provider

**Scope:** restricted staging and synthetic local test only. No migrations, production release, real administrator appointment, provider change or owner binding performed during development.

## Authority model

The existing operator role is not institutional ownership. A named MFA-confirmed operator becomes the founding access provider only after the Cloudflare custody holder runs the offline binding command. The single account ID is recorded in `system_metadata.institutional_owner_account_id` (key/value entry); authenticated browser routes cannot create, replace or transfer it. The founding owner cannot change their own role or revoke themselves from this workspace. Offline recovery remains with the authenticated Cloudflare account holder and retains mandatory MFA.

Existing role presets and server-side scopes are unchanged: operator, auditor, incident responder, privacy reviewer, audit reviewer. An appointed operator can perform existing operator activities but cannot provide access, even if their permissions are otherwise identical. No custom permissions or arbitrary privilege escalations are accepted.

## Review and staging operation

1. Merge the reviewed PR only after required CI. Do not change migrations or release pins automatically.
2. From the clean reviewed Git Bash checkout, run `bash scripts/staging-exec-admin/admin.sh list`. Check the existing owner account has a confirmed factor and named authority.
3. Run `bash scripts/staging-exec-admin/bind-owner.sh <existing-owner-account-id>`. Verify the printed email/label and staging database. Type `BIND` only if correct. Binding is one-time and audited; the command refuses transfer to another ID. No password or secret is emitted.
4. Deploy the reviewed Worker and its existing modified static assets through the protected staging pipeline only, with separate Owner authorization and all release gates. Sign out and sign in with MFA. The owner sees **Administrator management** in Control Console. Other operators do not see it.
5. Appoint a delegated administrator using their institutional email, name/label and existing scoped role. For every mutation, enter the owner's password, a fresh unused six-digit authenticator code, and a reason. Review and confirm. Privately share the 15-minute activation code. When the delegate sets their own password, authorize authenticator setup (10-minute code), then require their MFA sign-in. Codes are never emailed or stored in browser storage by this feature.
6. Pending activation codes can be replaced, existing roles changed, and delegated access permanently revoked. Role changes invalidate existing sessions; revoke also removes MFA and clears credential hashes. Disabled accounts retain history and cannot be silently reinstated. Authenticator recovery for existing confirmed factors remains offline through the existing owner CLI.
7. Sign out, verify the owner cannot revoke/demote themselves, and verify a delegated operator cannot access the list or mutate accounts. Confirm the institutional audit shows actor, target, action and reason. Never upload one-time codes.

## Safety and validation

- All access requires custody-verified named MFA sessions and the explicit owner binding; every read/write repeats the guard in D1. Fresh password/TOTP confirmation, replay fence, rate limits, revisions, owner exclusion and audit witnesses are enforced in the same atomic write batch. Stale target operations cannot reveal new secrets. Deny on quarantine or expired/revoked session.
- New routes are explicitly denied by both production runtime compositions. No production authority is claimed.
- Tests cover unbound/non-owner/merchant denial, immutable owner binding, appointments and replacement tokens, MFA authorization, replay attacks, stale revisions, self-revocation/demotion, role change/session revocation, wrong password, invalid roles/IDs and quarantine. Local targeted SQLite fixture is available with `TCDC_OWNER_ADMIN_SQLITE_TEST=1 node --test cloudflare/rehearsal/owner-admin.test.mjs` on Node 24; hosted Miniflare tests default to real D1 migrations. Local browser is not verified; the hosted D1/HTTP and browser suites must complete before use.
- The secret appears once on the owner screen, can be hidden, and is cleared on refresh, sign-out, or expiration. If a response is lost, reissue via the guarded workflow; don't retry account creation blindly. Administrative recovery and emergency custody remain separate from merchant/customer identity.
