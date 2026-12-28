# TCDC — Institutional Administration Access Recovery (provisional, local; staging NOT changed)

## 1. Audit result (read-only, staging D1, 2026-12-24)
| Item | Finding |
|---|---|
| Named administrator accounts (`institutional_accounts`) | **0** (no pending, active or disabled) |
| MFA factors, institutional sessions, auth events | **0** |
| Legacy platform keys | none usable (platform is not in legacy mode on staging) |
| Why the owner saw `invalid_credentials` | No named administrator was ever provisioned, so the sign-in form had nobody to authenticate. The Worker also masked several unrelated failures as the same raw code. |
| Gap 1 | Provisioning (`issue`, `authorize MFA`) existed only as library functions for tests; **no owner-controlled procedure** could run them against staging. |
| Gap 2 | Enabling named authority (`activateNamedAuthority`) had **no route**; with named authority off every platform read returns forbidden, so even a correctly provisioned operator could not open the console. |
| Gap 3 | No activation, authenticator-setup or recovery screen; the legacy-key form was always shown; raw error codes were displayed. |
| Gap 4 | No recovery path for a forgotten password or lost authenticator (disable is terminal and the email is unique). |

## 2. What changed (no migration; 0001–0041 untouched)
- **Owner-run tool** `scripts/staging-exec-admin/admin.sh` (+ `plan.mjs`, `recording-d1.mjs`). Uses the existing trusted library functions. It never creates a password: the account holder chooses it on the activation page. Statements contain only SHA-256 hashes; each one-time secret is printed once, then deleted. Actions: `list`, `issue`, `authorize`, `recover`, `recover-device`. Each is confirmed with a typed word, applied as one atomic import, verified read-only, and only then is the secret revealed.
- **Recovery**: `recoverInstitutionalLocal` returns the account to `pending_enrollment` with a fresh 15-minute single-use token, removes the old password and all sessions, and writes an identity event. `recover` keeps the confirmed authenticator (sign-in still needs the code); `recover-device` also removes the factor and forces full re-enrolment. Neither can ever sign anyone in or turn MFA off.
- **Worker routes**: `GET /api/v1/institutional/status` (two booleans only) and `POST /api/v1/institutional/authority/activate` (named operator session required; one-way; retires legacy keys; audit-logged). `transition_not_allowed` now maps to 409.
- **Interface** (`/platform`, `/platform/governance`): one Tentaship Commerce design; tabs *Sign in / Activate account / Authenticator setup / Reset access*; legacy key form hidden unless an unexpired legacy credential still exists and named authority is off; plain-language errors (no raw codes); expired sessions say so instead of "couldn't sign you in".
- Merchant and institutional credentials stay separate (`tcdc_inst_` namespace; merchant tokens are rejected on every institutional/platform route — tested).

## 3. Owner procedure (after Owner authorization of the staging change)
Permanent URLs (behind Cloudflare Access): `https://commerce-staging.tentaship.com/platform` and `/platform/governance`.
1. Deploy the Worker version that contains this change (separate pinned runbook; **not yet authorized**).
2. From a clean checkout of the reviewed commit, in Git Bash: `bash scripts/staging-exec-admin/admin.sh issue <your-email> "Platform owner" operator` → note the **account id** and the one-time **enrolment token** (15 min).
3. Open `/platform` → *Activate account*: paste the token, choose your own password.
4. `bash scripts/staging-exec-admin/admin.sh authorize <account-id>` → one-time authorization code (10 min).
5. *Authenticator setup*: enter email, password, code → add the displayed key to an authenticator app (TOTP, 6 digits, 30 s) → enter the first code.
6. *Sign in* with password + code. Because named authority is off, click **Turn on named authority** (one-way). The Control Console and Governance workspace now open.
7. Recovery any time: `admin.sh recover <id>` (forgotten password) or `admin.sh recover-device <id>` (lost authenticator), then repeat *Activate account* (and *Authenticator setup* for the device case).

## 4. Security properties
MFA is mandatory at every sign-in; the replay fence, per-account/IP rate limits, role scopes and identity/auth event logs are unchanged. No default passwords. Secrets never enter Git, SQL, logs or URLs. Recovery authority is the holder of the Cloudflare account (the same root of trust as deployment); there is no self-service email reset because no email provider is activated.

## 5. Verification evidence (local, synthetic)
See the completion report for exact commands and results. Hosted GitHub Actions results are recorded on the PR.

## 6. Limits and open items
- Single owner is the only recovery authority (no dual control). Wrangler's `--file` import is relied on for atomicity (as for migrations); the tool verifies state before revealing any secret.
- Lost authenticator and password cannot be recovered without the Cloudflare account holder; account email cannot be changed (disable is terminal).
- Authenticator key is shown as text (no QR); browser acceptance on staging, WCAG review and real-device checks are pending; production remains NO-GO.
- Staging deployment and the remote credential issuance are **not performed** and require the Owner's authorization.


## TCDC-ADMIN-ACCESS-R02 — Pending activation token replacement (staging only)
- If an issued activation token expires or is exposed, do **not** issue a duplicate account. Use `bash scripts/staging-exec-admin/admin.sh list` to check the account's state.
- From a clean, reviewed checkout, run `bash scripts/staging-exec-admin/admin.sh reissue <account-id>` only while the account is `pending_enrollment`. Confirm the named staging target with `APPLY`. The existing account ID, email, role and MFA state are preserved.
- The guarded, revision-checked operation replaces the enrollment hash, sets a new 15-minute expiry and records `account.reissue`. The old token cannot activate the account. Before revealing the replacement, the tool verifies its exact hash, current revision, expiry and audit event, not merely the account state.
- Keep the token private; enter it only in the Activate account tab. Complete password setup, owner-authorized authenticator enrollment and MFA sign-in as above. If the account has already progressed to `pending_mfa`, do not reissue; review the account and use the existing owner recovery procedure when appropriate.
- The operation changes staging only when the authenticated Cloudflare account holder confirms it. No new migration, Worker route, production deployment or automatic online authority grant.
