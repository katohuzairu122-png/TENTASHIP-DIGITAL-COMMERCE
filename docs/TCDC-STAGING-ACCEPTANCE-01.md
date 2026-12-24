# TCDC-STAGING-ACCEPTANCE-01 — Development closure and controlled staging preparation

Status: VERIFIED RELEASE PREPARED. Nothing here was deployed, migrated, provisioned or changed on Cloudflare. Production remains NO-GO.
PR #82 was already merged by the Owner (merge commit `df07707`, tree identical to the reviewed head `499e419`). Corrections found in this review are in a follow-up PR from `claude/tcdc-staging-acceptance-01`.

## 1. Verification evidence
| Check | Result |
|---|---|
| PR #82 head | `499e419766c2…` , merged 2026-12-24T13:47:47Z as `df07707` |
| Tree equality | `git rev-parse df07707^{tree}` = `499e419^{tree}` = `0a9e89234cb99bf1…` |
| Hosted CI on `499e419` | 12/12 success (browser job on Chromium, Firefox, WebKit included) |
| Hosted CI on `df07707` | see the follow-up PR record; the browser job was still running when checked |
| Release package at `df07707` | verifier PASS: 43 migrations, 31 assets; Worker bundle sha256 `686f39304c1d…4695` is byte-identical to the one built at `499e419` (content-addressed); source zips differ because the archive embeds the commit |
| **Superseded** | the follow-up fixes below change Worker code, so the bundle hash changes. Pin only from the commit that contains them (§11) |

## 2. Specification reconciliation
RFINAL-02A–J: the original specification text was never supplied (recorded in `docs/TCDC-FINAL-01-08-COMPLETION.md`); it cannot be reconciled item-by-item. What was delivered under FINAL-01–08 (location retirement, PWA assets, mobile navigation, WebP photos, free-start wording, alerts, release pipeline) is covered by the existing register. If you hold the 02A–J text, send it and each item will be mapped to a test.
FINAL-R01A–H: see `docs/TCDC-FINAL-R01-REGISTER.md`. Spot-audit against source in this review: R01A gates are present in every Worker path that creates a listing, order or request (`catalogue-authoring`, `order-submit`, `commerce-settings`, `booking-capacity/requestGate` used by booking submission, service schedule, quote conversion, reservation conversion and quote checkout); R01B–D confirmed by browser acceptance on three engines; R01E–F by 19 offline workflow tests and docs.

## 3. The three skipped Node tests
`account-recovery-browser`, `attendance-browser` and `merchant-mfa-browser` are skipped unless `TCDC_D1_BROWSER=1` (they need a real browser). They are **not skipped in hosted CI** (`browser-acceptance.yml` sets the variable and runs all three on three engines, plus `TCDC_EVIDENCE_DIR` for attendance). Run locally in this review with the variable set: account recovery pass, merchant MFA pass, attendance pass (53/53 checks). Effect on MVP acceptance: none.

## 4. Python fallback cannot bypass free-onboarding on staging/production
- Staging runs only the Cloudflare Worker + D1 + R2; no Python is deployed (`cloudflare/staging-deployment-contract.json`, generated config `main` = the bundled Worker).
- `tcdc/config.py` rejects any environment except development/test/staging, binds loopback only and uses a local SQLite file; there is no D1/Cloudflare client in the Python package. It cannot reach the staging database.
- The Worker exposes no legacy business-creation route (`createLegacyBusiness` is exported but unrouted), so no un-enrolled tenant can be created on staging.
- Residual: the Python fallback does not apply the free policy to its own local database (documented, local-only).

## 5. The 50-listing limit is not a commitment — defect found and fixed
Finding: the effective limit was `MIN(grant snapshot, live policy)` and orders/requests required grant AND policy. Lowering applied live, but **raising the policy could never lift existing businesses above their 50 snapshot**, i.e. the provisional number behaved as a permanent cap.
Fix (no migration change): the grant is only the eligibility marker; the **live** policy value is the limit and the live flags are the switches (`free-gates-d1.mjs`, `onboarding-d1.mjs`). Test added: raise 2 → 60 and a third listing succeeds for an existing grant. Policy range 1–200, operator-only, revision-checked, audited, no price. Behaviour to know: a business created while the policy was disabled has no grant; it needs a re-enabled policy plus an operator tier overlay (the supported remedy) — documented, not a defect.

## 6. Migration review (0042, 0043)
0042: new immutable `pcom_location_retirements`; guard trigger refuses default locations and any location with stock, QR, resources, orders, requests or memberships; retired locations accept no new stock/QR/resources/staff. No existing row is touched; history preserved by append-only triggers.
0043: new tables and triggers only; backfill inserts one grant per existing enrolled profile (staging: 3 profiles → 3 grants); `ALTER`/`UPDATE` of existing tables: none. Untouched: orders, requests, publications, MFA, licences. Staging reconciliation (read-only SELECT, 2026-12-24): 3 businesses, 3 profiles, 0 orders, 0 requests, 0 published versions, 41 receipts.

## 7–9. Workflow audit (`.github/workflows/staging-deploy.yml`)
Strengths verified by tests: manual only; default-branch only; typed confirmation for deploy; ancestor + green-CI gates; Environment approval; no concurrency cancel; step-level secrets; inputs via env (no expression injection); bundle reproducibility; receipts and backup proof; stop-on-first-failure; forward-fix only after MFA.
Corrections made in this review:
1. **Secrets were job-level** (visible to npm/build steps) → now only the secrets-check and pipeline steps receive them (test enforces).
2. **Evidence redaction** relied on hex patterns → exact-value redaction of AUD and namespace before upload (test with a non-hex AUD).
3. **Database identity**: preflight now requires `system_metadata product=TCDC` before anything else.
Verify-only cannot mutate: `run.sh` calls migrate/deploy/accept only in `MODE=deploy`; `common.sh`, `10_preflight.sh` and `20_backup.sh` contain no `--file`, `deploy`, `d1 create/delete/migrations`, `secret` or `r2` calls and every `sql` call is `SELECT`/`PRAGMA foreign_key_check` (tests). Calls used: `whoami`, `d1 execute --command SELECT`, `d1 time-travel info`, `d1 export` (read), `deployments list`.
Target restriction: Worker `tentaship-commerce-staging`, DB `tentaship-commerce-db-staging`, bucket `tentaship-commerce-media-staging`, host `commerce-staging.tentaship.com`, account INFINICUS (preflight whoami check) are constants; no Loyalty/Studio/production names appear (test). A token scoped as in §10 cannot reach other resources even if the script were wrong.
Not verifiable offline: GitHub Environment gating, real Wrangler output formats, third-party actions are pinned by tag not SHA (recommend SHA-pinning when convenient).

## 10. GitHub Environment configuration (Owner; never send values in chat)
1. Repo → Settings → Environments → **New environment** `staging`. Required reviewers: the Owner. Deployment branches: `main` only. Do not allow self-bypass.
2. Environment **secrets** (names exactly): `CLOUDFLARE_API_TOKEN`, `TCDC_NAMESPACE`, `TCDC_ACCESS_AUD`.
3. Environment **variable**: `STAGING_BASELINE_VERSION_PREFIX` = first 8 characters of the live Worker version (currently `82cf3c08`). After every successful deploy update it to the new version's first 8 characters (the next run stops if it does not match).
4. Token (create a **new** token, expiry ≤ 30 days; do not reuse any token seen in chat). Account-scoped to INFINICUS LLC only: Workers Scripts: Edit; D1: Edit; Workers R2 Storage: Edit (needed for the bucket binding); Account Settings: Read (whoami/account). No zone, DNS, Access, KV, other-account or user-scope permissions. Delete or let it expire after the run.
5. Settings → Actions → General: workflows may be read-only; no repository secrets needed.

## 11. Post-merge pinning without circular dependencies
`RELEASE.pin` lives in a commit that is *after* the commit it pins, so no cycle exists as long as the package is built from the **source commit** (never from the pins commit).
1. Merge the follow-up PR; let M be the merge commit on `main` and wait for hosted CI green on M.
2. Run the *Staging release package* workflow (or `python scripts/staging_package.py M out`) → note the Worker sha256 and verify it equals a second independent build.
3. Open a pins-only PR changing exactly two lines in `scripts/staging-exec-final/RELEASE.pin`: `SOURCE_COMMIT=<M full sha>` and `BUNDLE_SHA256=<bundle sha>` (0042/0043 hashes are already pinned). No other file.
4. Merge it (call the result P; CI green). The bundle hash is unchanged by P because the bundle is built from M.
5. Run the workflow from `main` with `source_commit = M`: it checks M is an ancestor, CI green on M and P, that the pin equals M, rebuilds twice, and compares the bundle hash to the pin.

## 12. Administrator activation
Follow `docs/TCDC-FINAL-R01F-ADMIN-READINESS.md` (Owner-run `admin.sh`, no default password; holder sets password and authenticator on `/platform`; `authorize` only after activation). Preconditions: Worker with PR #81 deployed (it is in `main`), staging at 43 receipts. Evidence to keep: `admin.sh list` before/after output (no secrets).

## 13. Password rotation (exposed staging merchant credential)
1. Sign in to the staging merchant account with the exposed password only if you must; otherwise skip to 3. 
2. Account settings → Password: enter current password, choose a new unique password (password manager), confirm. All sessions of that account are revoked.
3. If you cannot sign in: no self-service recovery exists (email delivery is deferred by design). Report the account's first 6 id characters (read-only query below) and authorize a separate Owner-run reset procedure; do not create new test accounts silently.
4. Also change the same password anywhere else it was used.
Read-only help: `SELECT substr(id,1,6) FROM users;` (staging shows two accounts).

## 14. Staging profile discrepancy — reconciled (read-only)
Query results on 2026-12-24 (SELECT only): 3 businesses, 3 profiles, 0 without profile; 2 accounts: one owns 2 businesses, one owns 1. The "3 vs 2" is 3 businesses under 2 accounts (shared-account design). No orphan, no legacy tenant. Re-runnable SQL (Owner or agent, read-only):
```sql
SELECT (SELECT count(*) FROM businesses) b,(SELECT count(*) FROM pcom_profiles) p,(SELECT count(*) FROM pcom_accounts) a,
(SELECT count(*) FROM businesses x WHERE NOT EXISTS(SELECT 1 FROM pcom_profiles y WHERE y.business_id=x.id)) orphans;
```

## 15. Real-device acceptance checklist (Owner; record device, OS, browser, pass/fail)
Merchant (phone, portrait): sign in; business selection compact; Home heading matches activity; Products → Add product with camera photo, name only → Save; price optional; availability switch; Menu tab copy link, QR; More hub entries (profile, locations, contact, notifications, plan, history, help) readable, Back works; Plan shows free text and no payment field; Messages filters; sign out clears screen; rotate to landscape; text zoom 200%.
Customer (second phone, no login): open QR/link; browse; add to basket; submit order request; track order; send quotation request; message thread; booking request; Explore/Orders/Requests/Account navigation persists on shop page; offline banner after airplane mode; install to home screen; no private data cached after sign-out.
Institutional (desktop): `/platform` shows Activate account; password + authenticator; sign in; free-onboarding policy visible; review queue; sign out; wrong code rejected; recovery flows after activation.
Cross-cutting: arabic/french switch renders without clipping (language is unreviewed); keyboard-only pass on desktop; screen reader spot-check; no horizontal scroll at 320/360/390 px.
