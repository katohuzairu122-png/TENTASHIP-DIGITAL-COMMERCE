# TCDC-STAGING-FINAL-01C/D — Owner-workstation runbook (restricted staging only)

Authorization: Owner message of 2026-12-23 ("FINAL-01C/D — CONSOLIDATED CONTROLLED STAGING EXECUTION"): controlled staging migration, deployment and synthetic acceptance. Production, DNS, Access, other INFINICUS products, paid services, live email and live payments are **not** authorized. Status of execution: **PREPARED — NOT EXECUTED** by the agent (connector 403; the scoped credential stays with the Owner).

## 1. Pre-execution record (agent-verified 2026-12-23)
| Item | Result |
|---|---|
| PR #71 final CI / merge | 11/11 checks green on head `98153f3`; merged as `a623e4f`; post-merge checks on `a623e4f` recorded in the completion report |
| Package from merged main | rebuilt twice, identical: Worker bundle: pinned to the clean in-tree build `da01723e…570dfa` (esbuild 0.25.2 + qrcode-generator 1.4.4; the earlier `fb4b10a5…` differed only by an embedded out-of-tree path comment), manifest `0e8e0c66…2bd78`, source zip `eaef4fc9…ff942`, 39 migrations, 25 assets, 0 missing; `sha256sum -c` OK |
| Staging D1 baseline (read-only) | 33 receipts, last `0033_commercial_resolution`, 100 tables, 2 users, 2 sessions, none of the 0034–0039 objects |
| Worker baseline | Owner evidence: live version `fb88fb58-1bb5-4095-aef2-b4dd53e7a351`. **Open item:** the Cloudflare API shows the Worker `modified_on` 2026-12-23T12:23Z (after that version's 12-19 creation), consistent with the Owner's workers.dev/preview toggles but not proven. `00_preflight.sh` therefore re-reads the live deployment and **stops if it is not `fb88fb58…` at 100 %**. |
| Access | Application "Tentaship Commerce Restricted Staging"; policy name **KATO HUZAIRU** (Owner, via Cloudflare API); one Allow rule, exactly one authorized tester; zero Bypass, zero Service Auth |
| Scripts validated | bash syntax; full apply logic (0001–0039 + receipts in the same import) against a local D1 via Wrangler 4.176.0: 39 receipts, 6 new objects, `foreign_key_check` empty; JSON helpers on real Wrangler output; Node config generator equals the reviewed Python generator (ignoring main/no_bundle/routes) and stages identical 25 assets; Wrangler dry-run uploads the verified bundle byte-for-byte |

## 2. Prerequisites on your workstation
Git Bash, Node 20+, a clone with this branch/commit, ≥ 2 GiB free on `D:` (default private area `/d/TCDC-staging-exec`, override with `TCDC_EXEC_ROOT`), and **Cloudflare authentication for the INFINICUS LLC account only**: either `npx wrangler login`, or a short-lived API token (Account → Workers Scripts: Edit, D1: Edit; no Access/DNS/Zone scopes) exported as `CLOUDFLARE_API_TOKEN` in that shell and revoked afterwards. Nothing in this repository stores any credential. Have the Worker **Settings → Variables** page open: you will paste `TCDC_NAMESPACE` and `TCDC_ACCESS_AUD` into hidden prompts (never commit or paste them into chat). No tester is signed in.

## 3. Commands (each stops on the first discrepancy and prints why)
```bash
git fetch origin claude/blissful-meitner-x4hxcw && git checkout claude/blissful-meitner-x4hxcw   # or main once the scripts PR is merged
bash scripts/staging-exec/00_preflight.sh   # read-only: rebuild + verify bundle/migration hashes, disk, login, D1 + live-version baseline
bash scripts/staging-exec/01_backup.sh      # FINAL-01C: Time Travel bookmark + verified export to D:
bash scripts/staging-exec/02_migrate.sh     # FINAL-01C: 0034→0039, receipt per file in the same import, FK check after each
bash scripts/staging-exec/03_deploy.sh      # FINAL-01D: same window; dry-run diff, typed DEPLOY, deploy verified bundle + 25 assets
bash scripts/staging-exec/04_verify.sh      # read-only checks + EVIDENCE.txt; unauthenticated probes must never return 200
```
Deploy details: no `routes` in the config (custom domain already attached; not re-registered), `workers_dev:false`, `preview_urls:false`, all seven variables supplied, both secrets inherited untouched, bundle uploaded unchanged (`no_bundle`), no cron, observability off.

## 4. Consequences you accept
The two existing synthetic accounts must enrol TOTP MFA at next sign-in (0037). After the first factor, order or request exists, rollback is **forward-fix only**; never re-promote any of the nine existing versions (all predate the 0037 trigger and would admit non-enrolled accounts without MFA).

## 5. Failure handling (MFA-safe recovery)
**A. A migration step fails (nothing deployed yet).** Stop. Do not run 03. The old Worker keeps serving (schema changes are additive). Keep the run folder; send me `migrate.log`. To return to baseline: `npx wrangler d1 time-travel restore tentaship-commerce-db-staging --bookmark=$(cat $RUN/BOOKMARK.txt)` (note the pre-restore bookmark it prints), then re-run `00_preflight.sh`. Allowed only while no MFA factor, order or request exists (always true at this stage).
**B. Deploy fails or the new Worker is defective.**
- Check first: `npx wrangler d1 execute tentaship-commerce-db-staging --remote --command "SELECT (SELECT count(*) FROM merchant_mfa_factors) f,(SELECT count(*) FROM commercial_requests) r,(SELECT count(*) FROM commerce_orders) o"`.
- *No factor/order/request yet:* (1) preferred — fix and re-run `03_deploy.sh`; or (2) return to the consistent baseline in one window: restore D1 to the bookmark **then** `npx wrangler rollback fb88fb58-1bb5-4095-aef2-b4dd53e7a351 --name tentaship-commerce-staging`. Never leave the old Worker running on the 0037 schema.
- *Any factor/order/request exists:* forward-fix only. Emergency stop without data loss: in Zero Trust → Access → the application, disable the Allow rule (Owner dashboard action; reversible); do not roll the Worker back or delete resources.
**C. Never:** touch another INFINICUS Worker/D1/R2/KV/Access app, change DNS, delete the custom domain, enable workers.dev/preview, or reuse the backup outside the private folder.

## 6. Credential rotation (previously exposed staging password)
The agent never used it. Rotate at the earliest safe opportunity: if it belongs to a Cloudflare/Access-linked identity, change it now, independently of this window; if it is the synthetic merchant account, change it after MFA enrolment with the product's change-password function (it revokes all that account's sessions) and keep the new value out of chat, Git and logs. Revoke any API token used for this run.

## 7. Evidence to return
`EVIDENCE.txt`, `BACKUP.SHA256`, `BOOKMARK.txt`, `deploy.redacted.log`, `baseline-version.redacted.json`, `new-version.redacted.json`, `migrate.log` (no secrets inside). Not the SQL backup. I then update the deployment contract with the actual new version/deployment IDs, 25 assets, single module and 39 receipts.
