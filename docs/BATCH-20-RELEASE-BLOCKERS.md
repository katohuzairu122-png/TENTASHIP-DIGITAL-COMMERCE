# TCDC — Institutional release decision register

Candidate 0.20.0 | INFINICUS LLC | 2026-12-16

**Decision: NO-GO for production.** Local synthetic-data rehearsal only. All 20 batches have been addressed; this does not certify the 100 roadmap blocks as complete. Batch 20 does not grant owner authorization. No infrastructure, existing Tentaship product, external provider or real customer data was changed.

## Release gates

| Gate | Evidence / current status | Exit criteria |
|---|---|---|
| 20A Functional acceptance | Cumulative unit and HTTP logs in docs; browser attempt blocked by administrator policy | Real-browser end-to-end journeys for each enabled mode, mobile devices, QR print/physical scanning, accessibility, error and recovery journeys |
| 20B Security and tenant isolation | Regression tests and focused source review; independent security audit not performed | Threat model; security review of every read/write, secrets, session boundaries, load/rate limits, adversarial payloads, dependency scan, TLS, administrator MFA and least privilege |
| 20C Performance and industry acceptance | Synthetic local 300-request lightweight benchmark; industry preset regression tests | Approved load targets, transactional load and soak testing, representative datasets, industry pilot sign-off |
| 20D Deployment and recovery | Fresh and repeat SQLite migration, database snapshot and isolated restore verified; no cloud environment | Approved stack, isolated staging, infrastructure as code, encrypted offsite backup incl. objects, restore/rollback drills and measured RPO/RTO |
| 20E Authorization | No owner authorization, production environment deliberately rejected | Written owner approval only after all applicable blockers closed and acceptance evidence reviewed |

## Blocking work register

| ID | Priority | Area | Required remediation / acceptance |
|---|---|---|---|
| RB-01 | P0 | Architecture and environments (01–02) | Approve stack, repository, domains, provider, budget, region. Replace reference WSGI server with production-grade runtime; secret management, TLS, operational isolation and observability. No public exposure of this prototype. |
| RB-02 | P0 | Identity and permissions (03, 13, 17) | Verified email, recovery, membership consent, scoped staff order privileges, credential rotation, administrator MFA/SSO, independent privilege review. |
| RB-03 | P0 | Product and customer journeys (04–09) | Browser/mobile/accessibility tests; secure media uploads/moderation and storage; product options and full checkout/customer accounts where in release scope; physical QR testing. |
| RB-04 | P0 | Order and inventory integrity (06, 10) | Owner-approved stock timing, expiry jobs, reconciliation, staff operations, order modification and post-acceptance cancellation with auditable compensation; no overselling in approved load tests. |
| RB-05 | P1 | Bookings and quotations (11) | Operating hours, holidays, capacities, merchant booking calendar, counteroffers, notifications, hold expiry reconciliation and conversion; exclude incomplete modes from launch until verified. |
| RB-06 | P0 if finance enabled | Payments and fulfilment (12) | Authorized gateway, signed webhook verification/idempotency, independently verified settlement and refund reconciliation, tax/invoice rules, delivery charges and address handling. Offline declarations are not settlement. |
| RB-07 | P1 | Console and intelligence (13–14) | Real browser acceptance, customer support and notifications, chart/report correctness, production-scale metrics. No unique-visitor conversion or predictive AI claims. |
| RB-08 | P1 | Industry packages (15) | Pilot each offered industry; specialized workflow gaps must be excluded or closed; repeated draft creation idempotency. Presets are not full industry solutions. |
| RB-09 | P0 | Licensing (16) | Remove or explicitly govern unassigned-local bypass, gate all chargeable writes, decide integration access on expiry, approve prices/terms and billing lifecycle. No live licence sale yet. |
| RB-10 | P0 | Institutional controls (17) | MFA, audit retention and external tamper evidence, provider telemetry and cost controls, granular admin authorization and tested incident runbooks. |
| RB-11 | P0 | Privacy, policy and continuity (18) | Launch jurisdictions and legal review, data inventory/export/deletion, retention enforcement, translated terms, encrypted offsite and media backups, full credential rotation. Local backup checksum is not authenticated encryption. |
| RB-12 | P0 if integration enabled | External integrations (19) | Approve licence/governance rules for reads; historical access scope and credential lifetime; actual webhook delivery/replay controls, POS contract, DNS ownership and TLS, consent-based Loyalty/Studio agreements. Keep all incomplete connections inactive. |
| RB-13 | P0 | Release certification (20) | Full browser, independent security assessment, transactional stress testing, staging deploy/rollback, signed owner decision. |

P0 blocks general production release (conditional P0 blocks its feature). P1 requires completion or explicit scope exclusion. Severity is a proposed engineering classification, not owner approval.

## Corrected in Batch 20

- Readiness now verifies exact packaged migration-name/hash manifest in a read-only connection and checks product identity. Missing or stale databases cannot report ready; this is a schema-manifest check, not complete data integrity certification.
- Direct Config construction now enforces local environment, loopback host and valid port, not only environment-variable loading.
- Deeply nested invalid authentication JSON now returns 400 instead of unhandled recursion error.
- New read-only release preflight reports `release_ready=false`, `owner_authorized=false`, `production_supported=false`. A successful process exit indicates local schema readiness only.

## Owner decisions (not granted)

OD01 stack/repository; OD02 infrastructure/cost/region; OD03 MVP pilot and disabled modes; OD04 brand/domain; OD05 commercial plans/pricing/licence enforcement; OD06 payments/fulfilment/tax jurisdictions; OD07 privacy/security/retention and legal approval; OD08 measurable performance, recovery and release targets. All remain open unless separately evidenced and ratified.

## Release order

1. Ratify OD01–OD08 and freeze explicit MVP scope.
2. Close P0 controls and the browser acceptance blocker on an authorized host.
3. Close or exclude P1 and conditional feature blockers; document the feature matrix.
4. Deploy only to separately authorized isolated staging; rehearse recovery, migration and rollback.
5. Collect independent security and pilot evidence, then request signed production authorization.

This package is not a production deployment artifact. No production token, signing key, customer data or live database is included.

> **CI policy note (2026-12-23):** GitHub Actions is the authoritative CI/CD. CircleCI and Azure DevOps are standby fallbacks and are not release criteria or blockers (`docs/ADR-CI-POLICY-02.md`). All other gates above are unchanged.
