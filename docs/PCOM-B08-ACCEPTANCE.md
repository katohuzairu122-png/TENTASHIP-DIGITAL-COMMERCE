# PCOM-B08 — Institutional acceptance, v0.38.0

**Disposition: LOCAL SYNTHETIC REHEARSAL PASSED; PRODUCTION NO-GO.**

## PCOM-19: implemented local recovery and trust safeguards
Offline restore previously retained order/request tracking credentials. `backup.rehearse` now replaces every distinct existing tracking hash with a randomly generated, non-disclosed replacement, shared between any linked converted request/order. It marks the copy `restore_quarantine=offline_only`. The original database and source backup remain unchanged. Normal WSGI startup, migrations and explicit staging startup refuse a quarantined database. Local preflight reports quarantine independently from schema integrity. No API clears quarantine. This is an application-level safeguard, not a defense against an administrator with arbitrary database access. A running server must never have its database replaced; no restored database may be activated in this release. Direct internal Python mutation methods are not a supported recovery entrypoint. Recovery is database-only, not encrypted, does not include media objects or offsite storage, and does not establish RPO/RTO. Guest credential replacement is not a customer recovery/reissuance workflow.

## PCOM-20: synthetic operational assessment
`python -m tcdc.pcom_acceptance PATH` reads only an explicitly initialized local staging workspace; returns aggregate violation counts, minimal record coverage and fixed NO-GO disposition. It never certifies an empty workspace, a pilot, legal eligibility, or a production release. An assessment is not exhaustive security testing or proof of correct workflow merely because rows exist. `scripts/pcom_b08_pilot.py` executes the cumulative loopback HTTP workflow then assesses the resulting synthetic staging copy and exercises offline restore credential rejection. All records are fictional; no external providers contacted. All 15 integrity checks passed on the generated data. Two Uganda profiles, one storefront, one consent-bound checkout, one confirmed service allocation, 20 alerts. Browser navigation blocked by administrator policy. No independent security review, authorized hosted staging or real Uganda merchant pilot performed.

## Release gates (all inherited classes remain open)
| Gate | Remaining requirement |
|---|---|
| RB-01 P0 | Production PostgreSQL migration and approved runtime, infrastructure, DNS/TLS, budgets, observability |
| RB-02 P0 | Real contact verification, recovery, institutional human MFA and staff authorization |
| RB-03 P0 | Real browser/mobile accessibility, secure media and physical QR acceptance |
| RB-04 P0 | Sustained workload, stock expiry and compensation/stock vs made-to-order semantics |
| RB-05 P1 | Rescheduling, no-show, shared capacity, private mobile destinations, quote gaps or explicit pilot exclusions |
| RB-06 conditional P0 | Approved provider-direct payment, settlement, refunds, tax, variable delivery fees and courier rules; live methods disabled |
| RB-07 P1 | External notification delivery/retries/preferences, support, analytics and operational UI |
| RB-08 P1 | Owner-approved precise pilot scope and representative merchant acceptance |
| RB-09 P0 | Approved pricing/terms and mandatory production licensing, eliminate local compatibility bypass |
| RB-10 P0 | Human institutional accounts/MFA, independent access and audit review |
| RB-11 P0 | Jurisdiction-specific legal review, privacy/retention/rights, encrypted offsite/media recovery and measured RPO/RTO |
| RB-12 conditional P0 | External delivery, DNS, adapters, integration security or explicitly exclude |
| RB-13 P0 | Authorized hosted staging, independent security, browser and sustained load evidence, signed institutional GO |

## Controlled next steps
The repository previously identified is katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE. No source import performed in B08. Verify private visibility and review source for sensitive content before import. Confirm detailed OD01–08 decisions (architecture selections do not equal release authorization), including jurisdiction/pilot exclusions, commercial terms and numerical acceptance targets. Implement production persistence and deployment architecture separately, close applicable P0/conditional gates and close or explicitly exclude P1 gaps, execute browser and independent security validation, and obtain signed GO. Do not activate real payments or communications before their distinct approvals. The B08 aggregate coverage requirement is a provisional local diagnostic, not a ratified pilot threshold. All 20 PCOM blocks addressed, not all commercially complete.
