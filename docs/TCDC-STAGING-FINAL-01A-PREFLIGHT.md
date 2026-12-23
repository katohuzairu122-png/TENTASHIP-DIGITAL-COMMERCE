# TCDC-STAGING-FINAL-01A — Read-only staging preflight (2026-12-23)

Baseline: `main` = `418df24136b332ba137ae1bec59b22fce9415361`. Only read-only inspection was performed. No remote migration, deployment, secret or credential change, Access change, e-mail or payment activation. Production NO-GO.

## 1. Evidence summary
| Item | Result |
|---|---|
| Post-merge Actions on main (418df24) | 7 workflows, 9 check runs: all success (CF02 atomic, bounded runtime, CF01 container, offline custody escrow, CF06A D1, local acceptance, MVP browser). |
| External Access denial probe (`staging-http-acceptance.yml`, dispatched on main) | run 51321289238: success (10 public paths reach Access, no Worker content). |
| Package checksums | Rebuilt from 418df24 in a clean tree and `sha256sum -c` OK: source zip `48288579…955763`, Worker bundle `fb4b10a5…4581f0a`, manifest `a76fb72e…cfb4b0`. |
| Staging D1 `tentaship-commerce-db-staging` (124c227f-…) | `schema_migrations` = **33 receipts, 0001–0033**, every sha256 equals the repository file (0 mismatches). 100 tables, 79 triggers, 157 indexes, **FK violations 0**. Rows: 2 users, 2 sessions, 2 PCOM profiles, **0 orders, 0 requests**. None of the 0034–0039 objects exist. |
| R2 `tentaship-commerce-media-staging` | exists; public access not re-read (permission). |
| Worker `tentaship-commerce-staging` | exists; last modified 2026-12-19T14:11:48Z; no other staging Worker. |
| NOT verifiable with current connector (HTTP 403 on deployments, settings, secrets, domains, schedules, subdomain, Access apps) | live deployment/version ID, bindings, secret names, custom domain, cron, workers.dev flag, Access application/policy/tester list. Last documented state: version 8 `08269755-4969-4ce2-9c1f-f35876472424`, deployment `3bb0be93-0e9a-4d0c-bc70-2ce8400e233d` (source ab20864); `staging-deployment-contract.json` still records an older version `71154223-…` / fcca86e and must be reconciled. Treat as UNVERIFIED until the Owner's scoped read token (Workers Scripts Read, Access Apps and Policies Read) is used. |

## 2. Exact outstanding changes (all need Owner authorization)
A. **Migrations 0034–0039** (6 files, SQLite hashes in the manifest; receipts file prepared, sha256 `5a67ece2…346370`):
0034 attendance outcomes · 0035 account recovery · 0036 merchant MFA · 0037 MFA enforcement (policy ON, trigger `sessions_require_mfa_proof`) · 0038 request messages · 0039 contact/location. All additive (no table altered or dropped).
B. **Worker deployment** from 418df24: one Worker version replacing the deployed lineage. The delta is much larger than R03/R04: **static assets 17 → 25 distinct files** (+discovery.html/js, i18n.js, i18n-messages.js, i18n-shell.js, i18n-attendance.js, transactions-native.html, transactions.js); module count and the contract (`staticAssetCount`, `moduleCount`) must be re-recorded after deployment. `CLAUDE.md` text "staticAssetCount stays 17" is superseded by this fact.
C. **Contract/doc update** after deployment (not before): `cloudflare/staging-deployment-contract.json` state fields.
D. Nothing else: no secret creation, no Access edit, no DNS, no e-mail binding (`TCDC_EMAIL_MODE` unset), no cron.

## 3. Compatibility facts that govern order and rollback
- 2 existing accounts and sessions survive; no account holds an MFA factor today. After 0037 the policy requires a factor at sign-in: existing testers sign in with password, receive an enrolment-only session, enrol TOTP, then proceed.
- The trigger blocks any runtime that tries to mint a session for a factor holder without the one-time MFA proof. An old (pre-0036) Worker re-promoted after 0037 would therefore lock factor holders out (fail closed), but would also let **non-enrolled** accounts in without MFA. That is a bypass of mandatory MFA, so pre-0036 Worker versions (incl. version 8 and `71154223`) must **never be re-promoted** after 0037.
- Data volume is tiny (1.1 MB, no transactions), so a backup and restore are cheap.

## 4. Backup, Time Travel and rollback (prepared, not executed)
Run only after authorization, from an Owner workstation with a short-lived token scoped to the exact account (Workers Scripts Write, D1 Edit for migration only; revoke after).
```bash
npx wrangler@4.176.0 d1 time-travel info tentaship-commerce-db-staging      # record the bookmark ID before any change
npx wrangler@4.176.0 d1 export tentaship-commerce-db-staging --remote --output "$PRIVATE/staging-pre-0034.sql"   # private storage, not the repo
sha256sum "$PRIVATE/staging-pre-0034.sql"                                   # record the checksum
```
Rollback strategy (MFA-safe):
1. Before any account enrols MFA or any order/request exists: data rollback = Time Travel restore to the recorded bookmark (`d1 time-travel restore … --timestamp/--bookmark`), Owner-executed, followed by re-running the read-only ledger check (expect 33).
2. Once any factor, order or request exists: **forward-fix only**. Never restore over live data.
3. Worker rollback = redeploy a previous build **that is 0037-aware** (this package, or a later fix), never version 8/`71154223`. Emergency stop without weakening MFA: keep Cloudflare Access in place and detach/disable the custom domain (Owner action), or deploy a maintenance responder; both leave data untouched.
4. After any rollback re-run the external denial probe and the ledger/FK checks.

## 5. Exact authorized-run sequence (for the later authorization; do not run now)
```bash
git checkout 418df24136b332ba137ae1bec59b22fce9415361 && python3 scripts/staging_package.py HEAD "$OUT" && (cd "$OUT" && sha256sum -c SHA256SUMS)   # must match section 1
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb
DB=tentaship-commerce-db-staging
npx wrangler@4.176.0 d1 execute $DB --remote --command "SELECT COUNT(*) n FROM schema_migrations"       # expect 33
npx wrangler@4.176.0 d1 time-travel info $DB ; npx wrangler@4.176.0 d1 export $DB --remote --output "$PRIVATE/staging-pre-0034.sql"
for f in 0034_booking_attendance_outcomes 0035_account_recovery 0036_merchant_mfa 0037_mfa_enforcement 0038_request_messages 0039_contact_location; do
  npx wrangler@4.176.0 d1 execute $DB --remote --file migrations/$f.sql            # stop on first error
  # insert ONLY that file's line from receipts-0034-0039.sql, then:
  npx wrangler@4.176.0 d1 execute $DB --remote --command "PRAGMA foreign_key_check"   # must return no rows
done
# expect 39 receipts, hashes equal to the manifest, 0 FK violations; then deploy the Worker (separate authorization)
```
The repository has **no wrangler config** and prior deployments were made through reviewed API/tooling; the deployment step must use a reviewed config that reproduces the verified settings exactly (custom domain only, `workers_dev` off, `preview_urls` off, no routes/cron, bindings DB/MEDIA/ASSETS with `run_worker_first`, vars, and inheritance of the two existing secrets without reading them). Compare settings before/after; do not promote if anything but the code and asset manifest differs. No preview URL exists, so the first production-path request is the post-deploy smoke.

## 6. Credential rotation procedure (prepared; not performed)
The staging account password pasted earlier is exposed. After deployment and MFA enrolment, the Owner (not the agent): sign in → `More → Account security` change password (`/api/v1/auth/password`, verifies the current password and revokes all sessions) → "sign out everywhere" (`/api/v1/auth/sessions/revoke-all`). Confirm the 2 existing sessions are gone. If the account will not be used, remove it from the Access tester list instead (Access policy edit, Owner). Never put the new password in chat or source. The Access OTP e-mail list and `TCDC_STAGING_ACCESS_EMAILS` are separate from the account password; do not rotate `TCDC_MFA_CUSTODY` (it seals every MFA seed; rotation needs the offline key-ring procedure).

## 7. Preview links (behind Access; exact tester e-mails only; valid only after authorized deployment)
Base `https://commerce-staging.tentaship.com`
- Merchant workspace `/merchant/personal` (`/` redirects here) · orders `/merchant/orders` · finance `/merchant/finance`
- Customer storefront `/s/<alias>` (302 to `/shop/<business-id>`); alias chosen by the owner when configuring the storefront, so it cannot be known in advance
- Discovery `/discover` · transactions page `/transactions` · guest order tracking `/track-order` · request tracking `/track-request` · health `/api/v1/health`
- Correction: the earlier note listing `/merchant` as an advanced console is wrong; that page is not Worker-routed.

## 8. Synthetic acceptance business
`docs/fixtures/staging-acceptance-fixture.json` defines "Demo Cafe (SYNTHETIC)", four items (one quote-only), a fictional WhatsApp number, two delivery zones and the seven acceptance scenarios (picture-first catalogue, storefront and menu, WhatsApp, Maps, enquiry and negotiation, collection and delivery checkout, private location sharing, preparation/dispatch/completion, tracking). It is documentation only: nothing is seeded remotely; the Owner enters it after deployment through the normal UI. Local rehearsal of the same flow is already covered by `scripts/r02/run_checkout.sh` (3 browsers).

## 9. Owner decisions required (each separately)
1. Authorize the read-only scoped token to close section 1's unverified items (or perform those reads).
2. Authorize migrations 0034–0039 on staging D1 (after backup).
3. Authorize the Worker deployment from 418df24 (asset set 25, reviewed config).
4. Accept the MFA-enrolment consequence for the 2 existing accounts, and rotate/remove the exposed account.
5. Accept that rollback is forward-fix after first enrolment/order.
Standing: OD-02/05/06/07/08, RB-01–13, external WCAG/real-device/translation/security reviews remain open. No payment, e-mail provider, paid API or production is requested.
