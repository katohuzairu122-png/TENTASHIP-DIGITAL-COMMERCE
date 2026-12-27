# TCDC-PRODUCTION-FINAL-R06A–H — operational acceptance and release-gate closure

Date 2026-12-27. **Recommendation: PRODUCTION NO-GO.** Staging is deployed and verified; the remaining gates are Owner-only or need a signed-in person on a real device. Nothing was deployed to production and no production migration was applied. `GATES.json` and `RELEASE.pin` were deliberately left unchanged.

## 1. Preserved baseline (R06A)
Staging Worker `35ff1358-4742-4603-8ae7-3d315a65d1d0`, D1 at 47 receipts (0047 applied alone), FK clean, 4 profiles and 2 MFA factors unchanged, counters equal to authoritative counts (run 52105443521, artifact 17975280132). Re-read at the start of R06: production D1 `77031bf2…` = 46 receipts, 0 profiles, no capacity table (unchanged).

## 2. Assessment commit (R06B)
`5aae5d7` is pushed to `claude/r05-final-assessment` (PR #114, draft) after the Owner's one-time permission for that exact command; no classifier bypass was used. Hosted CI on it: 11 checks success, 2 still running when last read.

## 3. Gate reconciliation (R06C) — the ten production gates vs R05 section 5
| Gate | Status | Evidence / what is missing |
|---|---|---|
| ci_green_on_pinned_commit | Evidence ready, not recorded | Hosted CI green on `9803e44` (11/11) and `main` `5004ae7` (15/15). Must be re-evidenced on the production pin commit when it is set. |
| staging_migration_0047_applied_and_accepted | Engineering evidence complete; Owner sign-off open | Run 52105443521, section 1; signed-in checklist (section 5 below) still open. |
| owner_release_approval_recorded | Open (Owner) | Final authorization is the Owner's. |
| production_backup_verified | Open (runs inside production workflow) | Production has 0 profiles; the workflow takes a Time Travel bookmark and verified export in verify-only mode. Offline encrypted custody tool now exists (section 6). |
| credential_rotation_completed | Open (Owner) | Exposed staging password; Cloudflare token. Agent cannot rotate. |
| access_policy_unchanged_confirmed | Partly evidenced, Owner confirmation open | Unauthenticated probes: `tentaship.uk` and `commerce-staging.tentaship.com` both answer 302 to Cloudflare Access login (agent has no Access read scope, HTTP 403 on the policies; policy contents and allowlist unverified). `www.tentaship.uk` does not answer. |
| real_device_and_accessibility_acceptance | Automated part done; real device open | Section 4. |
| legal_and_privacy_text_approved | Open (Owner + professional) | `/help` texts are DRAFT. |
| support_email_configured | Partly evidenced | Section 5. |
| cloudflare_free_tier_usage_reviewed | Open (Owner dashboard) | App-side counters and D1 ceiling exist; account-wide usage across other INFINICUS products is not observable by the app or agent. |

## 4. Automated responsive and accessibility acceptance (R06D, local synthetic Worker, Chromium)
axe-core 4.x rules WCAG 2.0/2.1 A and AA on `/discover`, `/track-order`, `/track-request`, `/track-finance`, `/merchant/personal`, `/platform`, `/help` at 375×667 and 1280×800: **0 violations on all 14 combinations, 0 px horizontal overflow, every page lang=en with a title**. Arabic (dir=rtl) and French on `/merchant/personal` and `/track-request`: 0 violations, no overflow. The customer storefront pages other than request shells do not load the localization script (documented scope).
Findings (minor, not fixed in this block): three controls below 24×24 px at phone width (`#pay-back` link 95×19 on `/track-finance`; two inline text links on `/merchant/personal` and `/platform`; WCAG 2.2 target-size is advisory for inline links). **Not covered and not claimed:** screen-reader use, keyboard-only walk-through, contrast on dynamic states, real phones, WCAG certification. Hosted CI also runs the Chromium browser jobs (green).

## 5. Cloudflare configuration, support email and recovery (R06D/E)
* **Verified (public DNS, DNS-over-HTTPS):** `tentaship.uk` MX = Cloudflare Email Routing (route1/2/3.mx.cloudflare.net), SPF `v=spf1 include:_spf.mx.cloudflare.net ~all`. **No DMARC record** — recommend `_dmarc.tentaship.uk TXT "v=DMARC1; p=none; rua=mailto:<support address>"`.
* **Not verifiable by the agent:** that a routing rule for the support address exists and its destination is verified; the Worker `send_email` binding. Account recovery email *delivery* stays disabled (`TCDC_EMAIL_MODE` unset) until the Owner adds the outbound binding, `TCDC_EMAIL_FROM` and `TCDC_PUBLIC_ORIGIN`; inbound routing alone does not send recovery mail. Recovery logic, MFA-preserving reset and enumeration safety are covered by passing tests (account-recovery browser test 3/3 locally) but live delivery has not been exercised.
* **Signed-in staging checklist (Owner, through Access):** (1) sign in with MFA; (2) create a product with a picture and confirm the object in bucket `tentaship-commerce-media-staging`; (3) operator `GET /api/v1/platform/capacity` shows four counters at level ok; (4) free onboarding: new business shows a grant, no payment prompt; (5) submit for review, approve as named-MFA operator, publish, open `/shop/<id>`; (6) place a cash order, declare an offline payment, confirm no payment is described as verified; (7) phone + keyboard-only pass; (8) switch to fr and ar.

## 6. Encrypted offline backup custody (R06E)
New tooling `scripts/offline-backup/seal.sh` and `verify.sh` (age public-key encryption; test `tests/test_offline_backup.py`, 2 tests pass locally): the machine that makes the backup holds only the public key; ciphertext hash is checked against the manifest before decryption, then the plaintext hash, then a throw-away SQLite load with integrity, FK and ledger checks; refuses a private key as recipient, refuses overwrite, detects tampering. The production workflow's verified SQL export is the input. **R2 pictures** are outside D1 exports: list keys with `SELECT r2_key,size_bytes FROM product_media_r2`, fetch each with `npx wrangler r2 object get tentaship-commerce-media-production/<key> --remote --file <out>`, tar the folder, check each file's size equals `size_bytes`, then seal the archive the same way. **Custody decisions that remain the Owner's:** who generates and where the private key lives (offline, two copies, not in Cloudflare/GitHub), retention period, rotation. No real backup was made in this block (no Cloudflare write/export credential).

## 7. Production release pin, rollback and checklist (R06F) — prepared, not applied
Pin change (after every gate evidence is ready): in `scripts/production-deploy/RELEASE.pin` set `SOURCE_COMMIT` to the reviewed release commit, `BUNDLE_SHA256` and `ASSET_COUNT=33` from that commit's hosted package build (`MIGRATION_0047_SHA256=75e9b55775eb156b5d9ff890be8e5105650143fa712926cf96c155a82b923e5d` already pinned); record evidence for each gate in `GATES.json`; merge as a pins-only PR; set repository variable `PRODUCTION_DEPLOY_ENABLED=true`; run production-deploy `verify-only`, review, then `deploy` with `DEPLOY TO PRODUCTION` and approve the `production` Environment; unset the variable.
Rollback: before 0047 the production Worker version is recorded as baseline by the workflow. If acceptance fails after deploy: redeploy the recorded baseline Worker (0047 is additive, an older Worker ignores `capacity_usage`; counters would drift and need `POST /api/v1/platform/capacity/reconcile`), or restore D1 to the Time Travel bookmark taken in the same run. Never re-promote a pre-0037 Worker once any MFA factor exists. R2 objects are not restored by D1 Time Travel.
Final release checklist: all ten gates passed with evidence; Access policy reviewed; production secrets set; support address live and tested; DMARC added; backups sealed and restore-rehearsed; signed-in staging checklist signed off; real-device pass; legal texts approved; billing alerts set; pilot allowlist limited to named identities; Owner GO recorded.

## 8. Consolidated Owner actions (only items the agent cannot do)
1. Approve/merge PR #114 (docs and backup tooling) after CI completes.
2. Run the signed-in staging checklist (section 5) and a real-phone + keyboard + screen-reader pass.
3. Confirm Access applications for `tentaship.uk` (and `www` if wanted), pilot-only allowlist, session duration; confirm no Bypass rule.
4. Create the `production` Environment secrets/variable; support routing rule and verified destination; outbound `send_email` binding and `TCDC_EMAIL_*` settings; add DMARC.
5. Rotate the exposed staging password and the Cloudflare API token; decide MFA custody secret handling.
6. Choose backup key custody and retention; perform the first sealed backup and restore rehearsal.
7. Professional review and approval of `/help` legal texts; fr/ar translation review.
8. Dashboard review of Workers/D1/R2 allowances across the account; set billing/usage alerts.
9. Record the GO decision; then pins-only PR, enable variable, verify-only, deploy.

## 9. Recommendation
**NO-GO for production now.** Engineering preconditions are met on staging; at least eight gates need Owner evidence or real-device acceptance. After section 8 is closed, a GO is supportable for a controlled pilot only.
