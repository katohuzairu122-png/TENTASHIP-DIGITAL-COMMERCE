# TCDC-UAT-01/02 — Staging backup, migration and coordinated deployment runbook

Status: PREPARED, NOT EXECUTED. Nothing here is authorized until the Owner issues explicit staging authorization after PR #74 is reviewed and merged. The agent cannot reach Workers/D1 write APIs; the Owner (or an Owner-designated operator) executes `scripts/staging-exec-uat/` from Git Bash.

## Scope
Staging only (`tentaship-commerce-staging`, D1 `tentaship-commerce-db-staging`). Applies migrations **0040** and **0041** on top of the verified 39-receipt baseline, then deploys the matching Worker. No production, DNS, Access, other-product resource, payment or e-mail change.

## Pinned inputs (fill at authorization time)
| Item | Value |
|---|---|
| Source commit | `20f54a9d5dd1a59dd48cebbc575bbce896c46fb0` — merge commit of PR #74; pinned in `lib.sh` |
| Bundle sha256 | `a290088ccf2a6e02acf035966ccba36acb7f0189924dff704814fc9c42f7dcbb` — in-tree clean build of that commit exactly as `00_preflight.sh` does (`npm install` of esbuild 0.25.2 and qrcode-generator 1.4.4 inside the extracted tree); reproduced on Linux and on the Owner's Windows host. `scripts/staging_package.py` builds with a symlinked `node_modules`, which changes two module-path labels and therefore the hash; it is not the pin source. Preflight rebuilds and refuses on mismatch |
| 0040 sha256 | `55b62d302787760e15d354aacd7331e8e9d66d0986dac152cb1b6f03a9edf389` |
| 0041 sha256 | `f42c12b1dda8eff18c18c6842114571b56100abceca66214a3287cda1c1d9ea7` |
| Baseline | 39 receipts, last `0039_contact_location.sql`; baseline Worker version is read live by preflight (never assumed) |

## Steps (each stops on any discrepancy; typed confirmations)
1. `00_preflight.sh` — read-only. Verifies 39 receipts, no 0040 objects, account/DB/Worker identity, records baseline version, prints a **reconciliation preview** (businesses that would be auto-reconciled: only `publication=1` with real published versions; expected 0 on the last verified staging read).
2. `01_backup.sh` — D1 export to the private run folder (outside Git) with checksum.
3. `02_migrate.sh` — applies 0040 then 0041 (hash-checked), verifies 41 receipts and the eight new objects, re-runs the integrity checks.
4. `03_deploy.sh` — builds/verifies the pinned bundle, prompts for the namespace and Access AUD at run time (never stored in Git), deploys, confirms the new version is live.
5. `04_verify.sh` — read-only post-checks (receipts 41, trigger/objects present, public routes default-deny for unapproved businesses, unauthenticated routes still return the expected statuses).
6. Synthetic acceptance (Owner, in a browser, synthetic data only):
   - a new business cannot publish a menu until the first business and first menu reviews are approved in the review centre; product/price/stock edits never need review;
   - business category change withholds public change until approved;
   - direct link and QR open the approved menu directly; suspended/unapproved links return 404;
   - three businesses under one account have distinct links/QR;
   - sign-in, registration (4 steps), password recovery screen, add-another-business (3 steps);
   - customer: order confirmation + tracking, payment summary, My requests, bottom navigation.

## Rollback
Forward-fix only. Do **not** re-promote any Worker older than the 0037 build once MFA factors, orders or requests exist (MFA bypass). If migration 0040/0041 fails part-way, stop, keep the backup, and escalate; do not hand-edit D1. The restore copy must never be promoted (guest tracking hashes remain).

## Known limits to accept at authorization
fr/ar strings unreviewed (customer transaction pages are English-only); no real-device or WCAG testing; legacy businesses are reconciled only where verified publication evidence exists; orders/requests flags remain operator-granted; production NO-GO.
