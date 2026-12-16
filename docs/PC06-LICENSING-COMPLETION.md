# TCDC-PC-06 — Licensing, Subscriptions and Billing Completion

Baseline v0.25.0; output v0.26.0. Local synthetic implementation only, no production authorization.

## Scope and evidence

| Block | Implemented | Remaining |
|---|---|---|
| PC-06A | Audited revision-checked strict policy; catalogue edit and QR reactivation gates | Mandatory production policy, exhaustive permissions review, integration/read access and other management paths |
| PC-06B | Atomic active-licence plan switches, same validity, downgrade capacity guard, mode guard | Scheduled changes, grace, trials, cancellation agreements, proration and paid renewal |
| PC-06C | Immutable synthetic expected/observed minor-unit comparison, revision and idempotency protection | Approved prices, provider abstraction, real invoices, verified signed webhooks, tax, real settlement reconciliation |
| PC-06D | Owner-only white-label and dedicated draft requests with eligibility and revision guards | Institutional review workflow, actual branding and dedicated infrastructure provisioning |
| PC-06E | Regression, CLI and loopback HTTP checks, preserved migration checksums | Browser, PostgreSQL, production security and commercial acceptance |

## Contracts

`licence_policy` is a singleton, revision 0 and strict=0 at migration. `Subscriptions.policy` is OS-operator only; writes a platform audit event. When enabled, an unassigned business cannot perform gated operations. Assigned inactive licences are restricted regardless of strict mode. Public published browsing, existing order processing/tracking, withdrawal and QR disable/retire remain available. Existing order retries preserve idempotency. This is not a comprehensive production entitlement boundary; inventory maintenance, staff administration, historical external read access and other existing paths retain inherited rules.

`Licensing.change(..., 'change_plan', expected_revision, operator, reason, plan_id=..., deployment_mode=...)` only operates on an active licence. Current usage includes retained catalogue/QR/branch rows under inherited counting rules. Downgrades below current usage are rejected; enterprise dedicated mode must explicitly change to shared when switching to a non-enterprise plan. The original start/expiry is preserved. History is appended atomically. Existing plans retain provisional limits and no approved prices. No renewal or financial effect occurs.

`Subscriptions.rehearse` is local OS authority, accepts `SIM-` references, a current licence revision, supported currency and bounded nonnegative integer expected/observed amounts. Returns difference = observed minus expected, matched/discrepancy, synthetic_only=true, settlement_verified=false. Unique reference per tenant; exact replay returns the previous record; differing values conflict. Comparisons against inactive licences are allowed for historical analysis and never change licence status or revision. No provider calls, actual invoices or charges.

`GET /api/v1/businesses/{id}/subscription` is owner/manager read-only. `POST .../subscription/deployment-drafts` is owner-only, exact current licence revision, active licence and relevant eligibility. Repeated same label and kind in a revision returns the existing draft; a different label conflicts. Drafts remain inactive and become stale on any licence revision change or when licence no longer active. Lists capped at 100 per type. No provisioning, DNS or branding change. Merchant Licence UI consumes these APIs. Browser interactions are not certified.

## Tests and evidence

- `docs/pc06-new-tests.txt`: new tests; `docs/pc06-inherited-initial.txt`: initial inherited suite, one stale migration count fixture failure (expected 17, actual 18 after removing the latest of 19 migrations); expectation corrected to 18. Other full-schema count expectations updated from 18 to 19. No runtime readiness check weakened.
- `docs/pc06-final-tests.txt`: combined final suite.
- `docs/pc06-http.txt`: actual loopback HTTP and trusted local CLI checks.
- `docs/pc06-migrations.txt`: migration SHA-256 manifest; previous 18 identical to PC-05 archive.
- `docs/pc06-js.txt`: JavaScript syntax checks (not browser acceptance).

## Owner decisions / release blockers

Strict policy is opt-in, local and platform-wide; immediate switches preserve dates; resource counting, draft stale-on-revision behavior and synthetic journal limits are provisional. No billing-provider implementation, authenticated institutional licence web UI, approved price, tax invoice, proration, subscription collection, actual white-label activation or dedicated installation. OS-level local authority is not production administrator authorization. RB-09/OD-05 remain open; RB-01/02/10/11/13 also unresolved. Never deploy the loopback prototype or introduce provider expenditure. Existing Tentaship Loyalty and Studio remain untouched.
