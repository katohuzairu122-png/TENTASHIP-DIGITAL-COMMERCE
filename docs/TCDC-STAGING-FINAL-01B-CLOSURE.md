# TCDC-STAGING-FINAL-01B — Preflight closure and controlled deployment preparation (2026-12-23)

Baseline `418df24136b332ba137ae1bec59b22fce9415361`; FINAL-01A evidence (`docs/TCDC-STAGING-FINAL-01A-PREFLIGHT.md`, commit 48d1d99) is preserved unchanged. Read-only; no remote change. Production NO-GO.

## 1. Cloudflare read blocker (attempted once more, not repeated)
The Cloudflare connector authenticates but returns HTTP 403 for Worker settings, deployments, secrets, custom domains, schedules and Access applications (the D1 and R2 reads via the older connector tools work). A narrowly scoped read credential was not supplied in this session, so these items remain **UNVERIFIED**.

**Exact Owner action (either one):**
1. *Reconnect the connector with read scopes* (Claude connector settings → Cloudflare → reconnect → grant): Workers Scripts **Read**, Access: Apps and Policies **Read**, Account Settings **Read**. No write scope.
2. *Or run these read-only commands yourself* (no secret values are printed; paste only the output):
```bash
export CLOUDFLARE_ACCOUNT_ID=b0ca727d821092e2e14720223ac07edb
npx wrangler@4.176.0 deployments list --name tentaship-commerce-staging
npx wrangler@4.176.0 versions list --name tentaship-commerce-staging
npx wrangler@4.176.0 secret list --name tentaship-commerce-staging        # names only
```
and, in the dashboard (read only): Workers & Pages → tentaship-commerce-staging → Settings (bindings, variables, domains & routes, triggers: no workers.dev, no preview URLs, no cron); Zero Trust → Access → Applications → the staging application → Policies (exact tester e-mails only, no bypass or service-token policy; copy the application AUD tag). Do **not** paste e-mails if you prefer; state only the count and that no bypass policy exists.
If a token is preferred: Cloudflare dashboard → My Profile → API Tokens → Create Custom Token, account INFINICUS LLC, permissions above (read only), expiry ≤ 24 h, then provide it only through the session's credential form, never in chat, and revoke it afterwards.

## 1a. Owner-supplied read-only output (received 2026-12-23)
Verified from `wrangler deployments list`, `versions list` and `secret list`:
- **Live version: `fb88fb58-1bb5-4095-aef2-b4dd53e7a351` at 100%**, created 2026-12-19T14:11:48Z, "STAGING-BRAND-03 merged PR 53 and responsive foundation PR 52" (merge commit `7f54c38`). It is the latest of 9 versions; both earlier records (`71154223`, version 8 `08269755`) were stale. The version timestamp matches the Worker's last-modified time seen read-only earlier.
- Secret names present: `TCDC_MFA_CUSTODY`, `TCDC_STAGING_ACCESS_EMAILS` (names only, as required).
- Deployment ID is not printed by `deployments list`; left unverified.
- **All 9 listed versions predate 0036 and are forbidden rollback targets after 0037.** After deployment the new version becomes the only permitted rollback lineage.
Settings page screenshot (Production), also supplied by the Owner: the seven non-secret variables match the generated config exactly (`TCDC_ACCESS_AUD`, `TCDC_ACCESS_ISSUER`, `TCDC_ENVIRONMENT=staging`, `TCDC_EXPIRY_ENABLED=0`, `TCDC_NAMESPACE` (valid 32-hex format; value deliberately not recorded here), `TCDC_RUNTIME=restricted-staging-v1`, `TCDC_STAGING_HOST=commerce-staging.tentaship.com`) plus the two secrets; bindings listed `DB` and `MEDIA` with the expected names; compatibility date 2025-04-01 and `nodejs_compat` match; no cron, queue or email triggers; observability off; placement default; no Git build connection. Nothing in the live variable set would be removed by the generated config.
Still UNVERIFIED: (a) the **ASSETS binding does not appear** in the Settings bindings list (the Worker requires `env.ASSETS`; confirm on the Overview/Bindings view or via `wrangler versions view fb88fb58-1bb5-4095-aef2-b4dd53e7a351`); (b) the full `TCDC_ACCESS_AUD` value (truncated in the image) and that it equals the Access application's AUD tag; (c) custom domain and the workers.dev / preview URL flags (Domains tab); (d) the Access application, tester count and absence of a bypass or service-token policy.

## 1b. Final Owner verification (2026-12-23) — all four open items resolved
`wrangler versions view fb88fb58-…`: bindings `DB` (D1 124c227f-…), `MEDIA` (R2 tentaship-commerce-media-staging) and **`ASSETS` present**; seven variables and two secret names present; handlers `fetch` and `scheduled` (no cron configured). Dashboard: the full `TCDC_ACCESS_AUD` equals the Access application's AUD tag (compared in the Owner screenshots; value not reproduced); Domains tab shows only the custom domain `commerce-staging.tentaship.com`, with the **workers.dev URL and the preview URL both disabled**. Access application "Tentaship Commerce Restricted Staging": one Allow policy (id equals the contract's `policyId`), **no Bypass and no Service Auth policy**, no public path overrides, session 1 h, destination only the staging host; the Owner reports the policy includes exactly one e-mail address (taken from the Owner's API inspection; not independently readable here). Minor: the applications list labels the policy "KATO HUZAIRU" while the detail view names the legacy reusable policy "Owner authorized staging tester" with the same ID; confirm this is only a display label.
Still not verifiable from here: deployment ID, live asset and module counts, and DNS records for tentaship.com (connector 403). Neither blocks the preflight; the asset delta is deliberately handled by deploying the reviewed 25-file asset set and re-recording counts afterwards.

## 2. Contract reconciliation (documentary; infrastructure values pending item 1)
| Field | Repository contract | Other record | Main source | Status |
|---|---|---|---|---|
| Deployed version | `71154223-…` (fcca86e) | version 8 `08269755-4969-4ce2-9c1f-f35876472424`, deployment `3bb0be93-0e9a-4d0c-bc70-2ce8400e233d` (ab20864, CLOUDFLARE-STAGING-04D) | — | contract is stale; live value UNVERIFIED |
| Static assets | 17 | 17 (version 8) | **25** (worker `allowed` set; exactly the 25 files in `tcdc/static` that are served; 11 legacy files are never served) | corrected: 17 → 25 on deployment |
| Modules | 34 (multi-file upload) | 34 | Wrangler bundles one module (`worker.js`, bundle sha256 differs from the esbuild package, expected) | `moduleCount` must be redefined as 1 bundled module after deployment |
| Migrations | 33 receipts | verified 33 (read-only, FINAL-01A) | 39 files | 0034–0039 outstanding |
| Variables `TCDC_NAMESPACE`, `TCDC_ACCESS_AUD` | `null` (deliberately not stored) | live Worker holds them | required by `stagingConfig`/`assertBindings` | must be copied from live settings at config-generation time |
The contract's `deployedSourceCommit`/`deployedVersionId` were corrected to the verified live version (deployment ID set to null, unverified) and a `preflight20261223` block records what is and is not verified. Asset/module counts stay as recorded until read from the live Worker.

## 3. Wrangler configuration (prepared and dry-run validated, nothing uploaded)
`scripts/staging_wrangler_config.py <ref> <dir>` writes `wrangler.jsonc` and an `assets/` directory containing exactly the 25 served files from the ref; it requires `TCDC_NAMESPACE` and `TCDC_ACCESS_AUD` from the live configuration and never writes secrets (existing secret bindings are retained by Wrangler on deploy). The config: name `tentaship-commerce-staging`, compat date `2025-04-01` + `nodejs_compat`, `workers_dev:false`, `preview_urls:false`, one custom-domain route `commerce-staging.tentaship.com`, no cron, D1 `DB`, R2 `MEDIA`, assets `ASSETS` with `run_worker_first`, observability off, the six contract variables.
Validation performed with **dummy** variable values in a scratch directory: `wrangler@4.176.0 deploy --dry-run` read the config, bundled the Worker, read 25 asset files (553 KiB, 116 KiB gzip) and listed bindings DB, MEDIA, ASSETS and the seven variables; it exited at `--dry-run` without contacting Cloudflare. Not validated: equality with live settings (item 1) and whether additional live variables exist that the contract omits (the earlier record mentions 12 bindings); compare the live Settings page against the generated config line by line before deployment; any live variable absent from the config would be removed by deploy.

## 4. Migration files and receipts
`manifest.json` from 418df24 lists SHA-256 for all 39 files; 0001–0033 equal the remote ledger exactly; 0034–0039 hashes: 0034 `7e698d49…ba39ffc`, 0035 `57c50340…a3ba0`, 0036 `ce7792aa…aaf9a`, 0037 `c12d5637…3e7a7`, 0038 `42ba4cb8…6852`, 0039 `f1ee7511…fbdeb` (full values in the manifest and `receipts-0034-0039.sql`, sha256 `5a67ece2…346370`). Source guard: 27 baseline + 39 sequential, PASS.

## 5. Coordinated sequence (do not run; each numbered step needs the Owner's go)
0. Close item 1; regenerate the config from live values; diff against the live Settings page. Stop on any difference.
1. Private backup storage: create a private encrypted location outside Git, outside CI and not publicly shared (for example an encrypted local folder or a private cloud folder with restricted sharing); record the SHA-256 of each file there. Never store it in this repository or Drive links shared with others.
2. `d1 time-travel info` (record bookmark) and `d1 export --remote` to that location; verify the export loads into a scratch SQLite database (33 receipts, 100 tables).
3. Apply 0034 → 0039 one by one with the per-file receipt and `PRAGMA foreign_key_check` (commands in FINAL-01A §5). Stop on the first error.
4. **Immediately** `wrangler deploy` the prepared config (same maintenance window; testers are not signed in). Between steps 3 and 4 the old Worker cannot mint sessions for factor holders; none exist yet, so there is no lockout.
5. Smoke: unauthenticated denial (Actions probe), then Owner sign-in through Access, MFA enrolment, health, then the acceptance scenarios.
6. Post-deploy: record the new version/deployment IDs, 25 assets, the single bundled module, 39 receipts, FK 0; then update the contract.

## 6. Rollback boundary (MFA safe)
- Allowed rollback targets are Worker versions built from 0037-aware source only (this baseline or later). Version 8, `71154223` and every pre-0036 build are **forbidden**: after 0037 they would admit non-enrolled accounts without MFA.
- Data restore (Time Travel) is allowed only while no MFA factor, order, request or new storefront exists. The trigger `sessions_require_mfa_proof` and the policy table make a rollback attempt fail closed for factor holders.
- After first enrolment/order: forward-fix only; emergency stop = detach custom domain (Owner), Access untouched.

## 7. Credential rotation (Owner only, after deployment and MFA enrolment)
Change the exposed account password in the merchant security screen (`/api/v1/auth/password`; verifies the current password; revokes every session), then "sign out everywhere"; confirm the 2 pre-existing sessions are gone. If the account is not needed, remove its e-mail from the Access tester policy instead. The Access issuer/AUD, `TCDC_STAGING_ACCESS_EMAILS` and `TCDC_MFA_CUSTODY` are untouched (rotating the custody secret invalidates sealed MFA seeds and needs the offline key-ring procedure). Nothing was rotated in this operation.

## 8. Existing staging records
The 2 synthetic accounts, their 2 sessions and 2 PCOM profiles are preserved: migrations only add tables/triggers/indexes and one policy seed. After 0037 these accounts must enrol MFA at next sign-in. No row is deleted, no order or request exists to lose.

## 9. Acceptance fixture and preview links
Unchanged from FINAL-01A: `docs/fixtures/staging-acceptance-fixture.json`; links `/merchant/personal`, `/merchant/orders`, `/merchant/finance`, `/s/<alias>`, `/discover`, `/transactions`, `/track-order`, `/track-request`, `/api/v1/health` on `https://commerce-staging.tentaship.com` (Access-gated, post-deployment only).

## 10. Classification
**PREFLIGHT VERIFIED — READY FOR OWNER-AUTHORIZED CONTROLLED STAGING DEPLOYMENT** (the Owner-listed items are verified; the three remaining unverifiable facts above do not gate the deployment). Verified: checksums, migration receipts, config generation and dry-run, asset/module reconciliation, rollback boundary. No further Owner read-only action is required. The consolidated authorization request is `docs/TCDC-STAGING-FINAL-01CD-AUTHORIZATION-REQUEST.md`. The target classification "PREFLIGHT VERIFIED — READY FOR OWNER-AUTHORIZED CONTROLLED STAGING DEPLOYMENT" is **not** claimed.
