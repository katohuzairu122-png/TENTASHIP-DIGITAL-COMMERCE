# TCDC-EMAIL-01-R02 — Registration sequence correction and bounded deployment confirmation (provisional, local; nothing deployed)

## Why
Owner staging acceptance of R01 showed the registration wizard still asking for business details ("Step 2 of 4") before any email check, because account and business were created
in one atomic request at the last step. R01 also deployed correctly to staging (run 52319975272: 0048/0049 applied, Worker `df5e1661…` live) but the pipeline stopped one second
after the upload, before Cloudflare reported the new version as live.

## Required sequence (now enforced)
1. Create the personal account (name, email, password). 2. "Check your email". 3. Verification email sent immediately. 4. Confirm through the single-use link.
5. Turn on two-step verification (owner/manager accounts, where the MFA policy is on). 6–8. Business type, details, review and create (private). 9. Open the business dashboard.

## Server-side rules (Worker; apply where email delivery is configured, i.e. `verificationRequired(mailer)`)
| Rule | Behaviour |
|---|---|
| Combined register-and-create | `POST /api/v1/pcom/register` → `409 registration_sequence_required`; nothing is written. |
| Account creation | `POST /api/v1/auth/register` creates the user only (no business, membership, profile, branch, location or `pcom_accounts` row) and sends the verification email. |
| Unverified account | `GET/POST /api/v1/pcom/profiles` and `/api/v1/businesses/*` → `403 email_verification_required` (R01 gate, unchanged). |
| Verified, no factor, MFA policy on | `POST /api/v1/pcom/profiles` → `403 mfa_enrolment_required`; `GET /api/v1/auth/account` reports `mfa_before_business: true`. |
| Verified and secured | First business is created private (owner membership, default location, grant marker); nothing is published; further businesses under the same account work as before. |
| Resume | Nothing is kept only in the browser: a new session (sign-out, closed tab, other device) reads `/auth/account` and `/pcom/profiles` and continues at the right step (confirm email → secure account → set up first business). |
| Deployments without email delivery (local/synthetic) | Unchanged: `/pcom/register` still works so existing local acceptance scripts and rehearsals remain valid. This is a compatibility path, never the staging/production path. |

## Decisions and deviations (please review)
* **No migration.** 0001–0049 are unchanged; the staging ledger stays at 49 receipts.
* **Account name and phone** are stored with the **first business** (the existing `pcom_accounts` row is created by the first profile; its guard refuses a later row with different values). The name typed at registration is held only in page memory and pre-fills the "Your details" step. A person who closes the page between steps 5 and 6 types it again. Persisting it earlier would need a new column (a migration) and is deliberately not done.
* **Contact step** (name, phone) is the first of four first-business steps; "Add another business" keeps three steps.
* **Two-step verification before the first business** reuses the existing account-security panel; the "Continue to business setup" button re-reads the server state, nothing is trusted from the client.
* **Existing accounts, businesses, ownership and approvals** are untouched; unconfirmed legacy accounts are gated, not deleted.
* Link handling stays automatic (single-use POST confirmation), as the Owner's recovery browser script expects.

## Staging deployment timing (`scripts/staging-deploy/common.sh: await_live_version`)
After upload the pipeline polls the live version up to `LIVE_POLL_ATTEMPTS` (default 12) times, `LIVE_POLL_SECONDS` (default 5) apart (about one minute), **only while the live version is still the recorded baseline**.
* New version seen → accept, with a note in the evidence file.
* A third, unexpected version → stop immediately as drift (no waiting).
* Never arrives → fail closed after the bound. The poll only reads; it never redeploys and never re-applies a migration. Receipts already recorded are not replayed (the forward-recovery path already applies only missing files).

## Evidence (local, synthetic)
* `registration-sequence.test.mjs` 9/9; `email-verification-gate.test.mjs`; full Worker suite 234 pass / 0 fail / 7 browser-only skipped.
* Real Chromium (`email-verification-browser.test.mjs`) 4/4: desktop 1280×800 and mobile 390×844 full journey (account only, verification, link single-use, MFA, four-step business wizard, dashboard), blocked recipient, resume after reload.
* `scripts/onboarding02_acceptance.py` (desktop + mobile, existing merchants and public links preserved) all PASS, 0 FAIL.
* Pipeline tests: late propagation accepted, never-live fails closed after the bound with one deploy only, third version stops as drift.

## Not done / needs the Owner
Hosted CI; staging redeploy of this source (needs a pins-only `RELEASE.pin` change after merge, Environment approval and an explicit dispatch); live-staging checks (real email delivery, Access, physical devices); Firefox/WebKit runs; fr/ar text review. Production remains NO-GO; all ten gates open.
