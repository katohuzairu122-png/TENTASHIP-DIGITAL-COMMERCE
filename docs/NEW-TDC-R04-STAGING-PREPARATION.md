# NEW-TDC-R03/R04 — Controlled staging package, migration plan and preview links (PREPARED, NOT EXECUTED)

Nothing here was run against Cloudflare, a remote D1/R2, Cloudflare Access or any provider. No remote migration, deployment, credential use, paid service or production action is authorized by this document.

## 1. Package (reproducible, tracked files only)
`python3 scripts/staging_package.py <git-ref> <out_dir>` produces: cumulative source archive (`git archive`, so no secrets, databases, caches, `dist/` or untracked files), the esbuild Worker bundle (no network, no credentials), `manifest.json` (commit and tree, per-migration SHA-256 for all SQLite files, static asset mappings with hashes, staging-contract summary, `authorized_actions` all false) and `SHA256SUMS`. Build it from the merged `main` commit; the checksums are recorded in the completion report, not committed (they would be circular).

## 2. Migration plan for the staging D1 (`tentaship-commerce-db-staging`) — Owner authorization required
Recorded state (`cloudflare/staging-deployment-contract.json`, checked 2026-12-19): **33** migration receipts, Worker deployed at `fcca86e`. Receipts for 0034 onward are **not recorded in the repository**, so the first step is read-only discovery; do not assume the ledger starts at 0035.
0. **Verify (read-only):** `SELECT version FROM schema_migrations ORDER BY version` and `PRAGMA foreign_key_check`. Apply every missing file, in order, from the first absent one through **0039** (expected: 0034 attendance if absent, 0035 account recovery, 0036 merchant MFA, 0037 MFA enforcement, 0038 request messages, 0039 contact/location). Hashes must equal `docs/IPT-MIGRATION-EXTENSIONS.json` (0028+) and the immutable baseline for 0001–0027. Stop on any mismatch.
1. **Backup first:** D1 export plus a Time Travel bookmark; record the bookmark ID.
2. **Apply** with the repository migration tool, one file at a time; after each: ledger row present, `PRAGMA foreign_key_check` empty. Expected final ledger count 39.
3. **Compatibility:** 0035, 0036, 0038 and 0039 only create tables/indexes/triggers; 0037 also seeds `merchant_mfa_policy` (enforcement ON by default) and adds the trigger `sessions_require_mfa_proof`. Consequence: the previously deployed Worker cannot mint sessions for accounts that hold an MFA factor, and **the Worker must never be rolled back past 0036 once factors exist**. Order of operations therefore: migrate, then deploy the new Worker immediately; test accounts that existed before 0037 must enrol MFA at next sign-in (enrolment-only session) — plan for this in owner acceptance.
4. **Rollback:** schema rollback is Time Travel restore to the bookmark, acceptable only before any staging account enrols a factor or places a request/order; afterwards use forward fixes. The restore is an Owner-executed action. Source rollback = redeploy the recorded version `71154223-dcb8-4545-995a-9be7d16c2546` **only if** 0037 has not yet been applied.

## 3. Deployment (Owner authorization required; unchanged protections)
- Worker `tentaship-commerce-staging`, custom domain `commerce-staging.tentaship.com` only; `workers_dev:false`, `preview_urls:false`, no routes, no cron; bindings DB, MEDIA (private R2), ASSETS (run_worker_first).
- Secrets must already exist (names only verified): `TCDC_MFA_CUSTODY`, `TCDC_STAGING_ACCESS_EMAILS`. This package changes none, does not rotate custody, and sets no email provider (`TCDC_EMAIL_MODE` stays unset, delivery disabled).
- **Cloudflare Access is untouched:** existing application `6e675103-…`, exact tester e-mail policy, no bypass policy, no service tokens. Any deployment tooling must re-verify the Access application and the denial probe (`staging-http-acceptance.yml`) before and after.
- Existing staging records (D1 rows, R2 objects, accounts, storefronts) are preserved: migrations are additive and nothing deletes data.
- Post-deploy smoke (read-only first): `GET /api/v1/health`, unauthenticated denial by Access, then owner sign-in through Access.

## 4. Preview links for Owner acceptance (behind Access; exact tester e-mails only)
| Purpose | Link |
|---|---|
| Merchant workspace | `https://commerce-staging.tentaship.com/merchant/personal` (`/` redirects here) |
| Advanced merchant console (separate sign-in) | `https://commerce-staging.tentaship.com/merchant` |
| Customer discovery | `https://commerce-staging.tentaship.com/discover` |
| Customer storefront | `https://commerce-staging.tentaship.com/s/<alias>` — the alias is chosen by the owner when the storefront is configured (More/Home → storefront). It cannot be known before that; do not guess one. |
| Guest order tracking | `https://commerce-staging.tentaship.com/track-order` |
Local equivalent today (synthetic, loopback only): `node scripts/r02/serve.mjs approved seed checkout` prints a base URL; open `<base>/store/<catalogue>` and `<base>/merchant/personal`.

## 5. Owner acceptance checklist (real phone, after authorized deployment)
Sign in through Access → complete MFA enrolment → Contact and location (invalid number refused, valid saved, visibility off by default) → publish → open the storefront: WhatsApp/Directions only after switching on → leaving-Tentaship notice names the service → item "Ask on WhatsApp" text names the item → request, offer, accept → checkout form offers collection/delivery zones with fee before consent → delivery order → optional location share needs consent → merchant sees "Message customer on WhatsApp" and "Open delivery location in Google Maps" (audited) → accept/decline through existing order transitions. Record results; none of this is claimed done.

## 6. Outstanding requirements before a staging run
Owner: authorize remote migration and deployment (separately); rotate the exposed staging credential; confirm tester e-mail list and Access state; decide retention for stored delivery coordinates and contact data (OD-07); approve the accepted-quotation checkout and WhatsApp/Maps visibility defaults. External: real-device and WCAG review, native fr/ar review, independent security review. Not authorized and not prepared: email provider activation, paid WhatsApp/Maps APIs, production.
