# TCDC-UAT-01/02-RFINAL — staging deployment runbook (PREPARED, NOT EXECUTED)

Status: PREPARED. Nothing here is authorized until the Owner states, in a new message, that the RFINAL staging run is authorized. Production NO-GO.

## What changes
- Worker only: the bundle built from `main` at **8843c6ce7b99b8444e412c2cd76f1240554c901b** (merge of PR #79), bundle sha256 `e08f1736915f597c99f4d82c28cb22974f93c64bf59713b90cbbe4e493bdad70` (reproduced locally with esbuild@0.25.2 + qrcode-generator@1.4.4), plus **26** static assets (new: `customer-shell.js`).
- **No database migration.** D1 stays at 41 receipts (last `0041_publication_enforcement.sql`); the preflight and verify steps fail if that is not true.
- Bindings, secrets, Access policy, custom domain and DNS are not touched (config has no `routes`; workers.dev/preview off). Namespace and Access AUD are typed at run time and never stored in Git.

## Scripts (`scripts/staging-exec-rfinal/`, run by the Owner in Git Bash from the repo root after `git fetch origin main`)
| Step | Command | Effect |
|---|---|---|
| 0 | `bash scripts/staging-exec-rfinal/00_preflight.sh` | Read-only. Rebuilds bundle from the pin and compares hash; checks 41 receipts equal source bytes, no FK violations, governance objects present, live version starts `e0733e88` (the UAT-01/02 deployment). |
| 1 | `bash scripts/staging-exec-rfinal/01_backup.sh` | D1 Time Travel bookmark and verified private SQL export (type `BACKUP`). |
| 2 | `bash scripts/staging-exec-rfinal/02_deploy.sh` | Dry run must show identical bytes and 26 assets, then type `DEPLOY`. |
| 3 | `bash scripts/staging-exec-rfinal/03_verify.sh` | Read-only evidence file; unauthenticated probes must never return 200. |

Each script stops on the first discrepancy. Paste each output back; do not continue past a STOP.

## Rollback (forward-fix only)
The database is not changed, so the Worker could be reverted to the previous version `e0733e88-ecca-4a7b-a5e9-427da76232ea` (recorded by preflight as the baseline). That version already enforces MFA (0036/0037) and publication governance, so reverting is safe; **never** promote a version older than 0037.

## Acceptance (Owner, after verify passes; synthetic data only)
1. Sign in through Access, then the Commerce sign-in screen: single card, "Sign in to Tentaship", language switch in the card.
2. My businesses screen with business cards; app bar shows My businesses / Account / Sign out.
3. Account screen: password, verification, sessions, MFA (no turn-off control for owner/manager), language.
4. Workspace tabs match the business type (Products / Services / Mixed / Quotations); Business settings and locations under More.
5. Catalogue: add-item form, action menu (dropdown on desktop, bottom sheet on phone), full-screen preview Desktop/Mobile.
6. Customer pages `/discover`, `/track-order`, `/track-request`, `/track-finance`: the five-item nav (Home, Explore, Orders, Requests, Account) is present on all, highlights the current route, survives refresh and back/forward, and does not cover content on a 390 px phone.
7. Publishing still needs approval (no bypass); `/merchant` Advanced Console remains unreachable (404) and no link points to it.
8. Check 320/390/768/1024/1440 px; record pass/fail per step.

## Not claimed
Hosted staging acceptance, WCAG, real-device testing, fr/ar translation review and production readiness. Open staging items: `04_verify.sh` evidence from the UAT-01/02 run, the 3-vs-2 profile discrepancy, and rotation of the exposed staging password.
