# PC-09 — Comprehensive Browser, Security and Performance Acceptance
Baseline PC-08 v0.28.0 | Candidate v0.29.0 | 2026-12-16 | INFINICUS LLC

**Disposition: LOCAL ACCEPTANCE PARTIAL; PRODUCTION NO-GO.** No external provider calls, real customer data, charges, deployment or existing Tentaship changes.

## Scope and results

| Block | Evidence obtained | Outstanding |
|---|---|---|
| PC-09A | 23 inherited HTTP/CLI smoke scripts completed; focused guest, merchant and stock workflows passed | End-to-end browser interaction, mobile devices and physical QR pilot |
| PC-09B | Merchant/platform role boundaries, wrong guest key, cross-tenant and auditor write rejection | Independent comprehensive privilege review, real browser workflows, MFA/SSO |
| PC-09C | Shared bounded JSON decoder, eight added automated tests, 16 focused adversarial HTTP checks | Independent penetration testing, dependency audit, production auth/network controls |
| PC-09D | Eight-client local threaded transactional/read benchmark, recovery rehearsal and lightweight benchmark | Ratified thresholds, production stack, larger representative datasets, sustained load/soak and capacity tests |
| PC-09E | 12 static HTML shells, 13 JavaScript syntax checks and six regional locale dictionaries passed | Dynamic DOM, layout, keyboard, screen reader, WCAG, translations/native-speaker review and defect closure |

## Verified corrections

Before correction, duplicate email fields, a NaN value in an additional field, and an unpaired surrogate in an additional field each returned HTTP 201 on the local registration route. See `pc09-before-parser.txt`. All three now return HTTP 400 `invalid_json`; see `pc09-after-parser.txt`. A shared decoder replaces the five independent decoding entry points. It enforces JSON media type, decimal Content-Length and existing maximum sizes, exact read length, strict UTF-8, a JSON object, unique keys at every level, finite numbers, signed 64-bit integer limits, valid Unicode and a 64-level nesting limit. The eight new tests verify all five entry points, valid Unicode (including valid surrogate pairs), bounds, malformed input, no account creation after duplicate keys, and protective response headers. The before/after records are synthetic, not real account data.

The historical Batch 20 recovery script's hardcoded migration count was updated to the number of packaged SQL migrations, retaining its exact manifest and restoration assertions. This is a test-harness maintenance correction, not a new migration or changed readiness control.

## Validation

- 346/346 automated tests (338 inherited + 8 new), 59.659 seconds recorded; no failures.
- 23/23 inherited smoke scripts (HTTP/CLI; not 23 individual endpoint checks).
- 16/16 new focused HTTP assertions: role, tenant, key, request validation, route/method and escaped product markup.
- 112 threaded benchmark requests, eight clients; no unexpected responses.
- 300 lightweight benchmark requests, four clients, plus 11 HTTP interface/readiness checks in the recovery rehearsal. Fresh and repeated migration, backup/restore, session invalidation and original preservation passed.
- 12 HTML static shells (basic structure, unique IDs, controls/labels); 13 JavaScript syntax checks; six provisional regional dictionaries (six labels each; ar RTL metadata).
- 21 inherited migrations unchanged, no new SQL.
- Chromium navigation to merchant interface failed with `net::ERR_BLOCKED_BY_ADMINISTRATOR`. No rendered UI or interaction was validated. Do not bypass policy. Browser acceptance remains blocked.

## Measured loopback performance

| Scenario | Requests | Clients | p50 ms | p95 ms | Max ms | Expected HTTP responses |
|---|---:|---:|---:|---:|---:|---|
| Guest order submission | 24 | 8 | 41.42 | 215.33 | 267.11 | 24 × 201 |
| Competing order acceptance | 24 | 8 | 19.08 | 95.93 | 115.60 | 12 × 200, 12 × 409 insufficient stock |
| Published catalogue reads | 64 | 8 | 12.62 | 40.38 | 50.21 | 64 × 200 |
| Health | 100 | 4 | 2.86 | 10.18 | 17.64 | 100 × 200 |
| Readiness | 100 | 4 | 10.21 | 20.51 | 33.81 | 100 × 200 |
| Merchant HTML | 100 | 4 | 2.63 | 3.24 | 3.91 | 100 × 200 |

The eight-client benchmark used a threaded local WSGI server, a single synthetic tenant/order cohort and SQLite, not the approved production runtime. In the 24-order/12-unit scenario exactly 12 accepted, 12 conflicted, remaining on-hand stock was zero, exactly 12 allocation receipts existed and no finance events were created. This verifies a bounded concurrency case only; it cannot establish capacity, latency SLOs or freedom from overselling under all workloads.

## Evidence

`pc09-final-tests.txt`, `pc09-http-suite.txt`, `pc09-transaction-benchmark.txt`, `pc09-recovery-rehearsal.txt`, `pc09-static-audit.txt`, `pc09-js.txt`, `pc09-browser-merchant.txt`, `pc09-before-parser.txt`, `pc09-after-parser.txt`, `pc09-migrations.txt`. Reproduce via `tests/test_pc09.py`, `scripts/pc09_acceptance.py`, `scripts/pc09_static_audit.py` and `scripts/batch20_rehearsal.py`. The browser error is evidence of an environment restriction, not an application defect or a successful browser test.

## Release decision

All 13 original blocker classes remain open or conditional. The supplemental `PC09-RELEASE-GATE-REGISTER.md` documents current dispositions and exit evidence. The next batch must not promote this package or remove the production guard merely because local checks passed. All owner decisions OD01–OD08 remain unresolved unless separately documented. Independent security acceptance and authorized browser/device testing are mandatory before launch.
