# TCDC-FINAL-R01F — Institutional administration readiness

Preserves PR #81 (named institutional accounts, MFA, recovery, audit). No code change in this block; this is the supported procedure.

## Rules
- **Never run `scripts/staging-exec-admin/admin.sh` against anything but the real staging account, and only by the Owner.** The agent never runs it against Cloudflare and never uses the synthetic admin helpers for staging.
- **No default credential exists or may be created.** The holder sets their own password on `/platform` (Activate account) and enrols their own authenticator.
- **Exposed staging password:** a staging email and password were pasted into an earlier chat message. Treat that credential as compromised: change it now (merchant sign-in: Account settings → Password; this revokes all of that account's sessions). Do not reuse it anywhere.

## Procedure (Owner, Git Bash, clean checkout of the reviewed commit, after the Worker with PR #81 is deployed)
```bash
bash scripts/staging-exec-admin/admin.sh list
bash scripts/staging-exec-admin/admin.sh issue <owner-email> "Owner" operator
```
1. Open the activation link shown once, choose a password, enrol the authenticator on `/platform`.
2. `bash scripts/staging-exec-admin/admin.sh authorize <account-id>` — one-way switch to named MFA authority (after the password step).
3. Sign in on `/platform` with password + authenticator; review publication approvals, entitlements, the free-onboarding policy (`/api/v1/platform/free-onboarding`, operator only) and audit.
4. Forgotten password: `admin.sh recover <account-id>` (authenticator kept). Lost device: `admin.sh recover-device <account-id>` (password and authenticator reset). MFA is never disabled by recovery.

## Preserved guarantees
Secrets appear only as hashes in SQL and are revealed once after the state is verified; merchant and institutional credentials stay separate; every change is audited without credentials; the Worker routes `GET /api/v1/institutional/status` and `POST /api/v1/institutional/authority/activate` are unchanged. Nothing here was executed against Cloudflare by the agent.
