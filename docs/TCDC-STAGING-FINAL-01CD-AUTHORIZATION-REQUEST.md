# TCDC-STAGING-FINAL-01C / 01D — Consolidated Owner authorization request (NOT AUTHORIZED; nothing executed)

Scope split (proposed by this document; the Owner may redefine it): **01C** = staging D1 backup and migrations 0034–0039; **01D** = coordinated Worker deployment and smoke. Baseline: application code at `418df24` (Worker bundle sha256 `fb4b10a5ffba338fc886d6747a7a6f4ad103fc1f79264c7633dad5fd14581f0a`); the package must be rebuilt from the `main` commit that contains this documentation (the source zip and manifest change, the Worker bundle does not). Preflight evidence: FINAL-01A, FINAL-01B (§1–§1b). Production NO-GO; one authorized tester; existing Access untouched.

## What would change (exactly)
| # | Change | Resource | Reversible? |
|---|---|---|---|
| 1 | Time Travel bookmark + `d1 export` to private storage | D1 `tentaship-commerce-db-staging` (read only) | n/a |
| 2 | Apply 0034, 0035, 0036, 0037, 0038, 0039 in order; one receipt row each (hashes pinned in the manifest) | same D1 | Restore to bookmark only before first MFA enrolment/order; afterwards forward-fix |
| 3 | Deploy one new Worker version from the generated config (25 assets, one bundled module, 7 variables unchanged, 2 existing secrets inherited) | Worker `tentaship-commerce-staging` | Only to a 0037-aware version; all 9 existing versions are forbidden targets |
| 4 | After success: update `staging-deployment-contract.json` | repository | yes |
Not changed: Access application and policy, DNS, custom domain, workers.dev/preview flags, secrets and their values, R2 contents, any other INFINICUS Worker, D1, KV or R2, e-mail, payment, paid features.

## Known consequences to accept
- 0037 enforces merchant MFA: the 2 existing synthetic accounts must enrol TOTP at next sign-in. The single Access tester is unaffected by this step until sign-in.
- Between 01C and 01D the old Worker runs on the new schema (additive; no factor exists, so no lock-out). Run both in one window; if 01D fails, the old Worker keeps serving until the Owner decides.
- Wrangler bundles one module; asset count rises 17 → 25; the contract values are re-recorded afterwards.
- The 11 unserved legacy static files are not uploaded.
- `TCDC_NAMESPACE` and `TCDC_ACCESS_AUD` are supplied from the Owner's environment at config-generation time and never committed or logged.

## Preconditions (all must be true before starting)
1. PR #71 merged; package rebuilt from that `main` commit; `sha256sum -c` passes; source guard passes.
2. Owner confirms private backup storage (encrypted, outside Git/CI/shared links) and records each file's SHA-256.
3. A short-lived Cloudflare token scoped to account INFINICUS LLC and this Worker/D1 only (Workers Scripts Write, D1 Edit; no Access, DNS or other-product scopes), delivered through the credential form or used by the Owner on their workstation, revoked afterwards.
4. Maintenance window; the tester is not signed in.
5. The Owner has noted the staging credential rotation (FINAL-01B §7) and will perform it after enrolment.

## Execution and stop conditions
01C: bookmark → export (verify loads in scratch SQLite: 33 receipts) → per file: apply, insert its receipt, `PRAGMA foreign_key_check` empty → final: 39 receipts, hashes equal manifest, 0 FK violations. **Stop on any error, mismatch or non-empty FK result; do not continue to 01D.**
01D: regenerate config; diff against live Settings (vars, bindings, domain, flags, compat) — **stop on any difference** other than code/assets; `wrangler deploy`; record new version/deployment IDs; unauthenticated denial probe (GitHub Actions) must still pass; health check; Owner signs in through Access, enrols MFA; then acceptance scenarios (fixture: `docs/fixtures/staging-acceptance-fixture.json`). **Stop and report on any failure; no automatic rollback to a pre-0036 version.**

## Decision requested (answer each separately)
A. Authorize 01C (backup, bookmark, migrations 0034–0039): YES / NO.
B. Authorize 01D (Worker deployment, smoke): YES / NO; execute together with A in one window: YES / NO.
C. Who executes: Owner workstation (recommended; scoped short-lived token stays with the Owner) / agent via the credential form.
D. Backup location confirmed and the namespace/AUD to be supplied at run time: YES / NO.
E. Accept the MFA-enrolment consequence and forward-fix-only rollback boundary: YES / NO.
F. After success, enable owner acceptance testing with the synthetic fixture; no real customer data: YES / NO.
Silence, a green CI run or the previous preflight evidence is not authorization.

## Explicitly outside this request
Production resources or hostnames, DNS, Access changes, secret creation or rotation, e-mail or payment activation, paid subscriptions, other INFINICUS products, new development (no R05).
