# TCDC-FINAL-CLOSURE-01 — Consolidated closure report (provisional; no production change made)

Date 2026-12-27 (OD register updated with Owner decisions from issue #104). Statuses: IMPLEMENTED, TESTED, BLOCKED (owner/external), DEFERRED. Nothing here approves a release; **final recommendation: NO-GO for public launch.**

## 1. Independently verified baseline
| Claim | Evidence | Result |
|---|---|---|
| PR #102 merged as 733640f | `git merge-base --is-ancestor`; PR API `merged=true` | VERIFIED |
| main CI at 733640f | 8 workflows on main all `success` (package, D1 runtime, local acceptance, atomic, container, runtime, escrow, browser) | VERIFIED |
| Production D1 | read-only query: 46 receipts, 0 profiles, 0 merchant MFA factors | VERIFIED (no writes) |
| Production Worker exists | `tentaship-commerce-production`, modified 2026-12-27T05:45:28Z | VERIFIED (exists) |
| Worker version 4da9dbe5 deployed | connector cannot read deployment versions | **UNVERIFIED by me** — owner or a verify-only run must confirm |
| `tentaship.uk` owner-only Access | unauthenticated GET of `/discover` and `/api/v1/health` returned 302 to the Cloudflare Access login | VERIFIED |
| Public onboarding/payments off, R2 private | no evidence reachable without Access | UNVERIFIED |
| PR #103 | draft, 13 checks (12 passed, 1 running at last read) | final status to be re-read before merge |

## 2. Work packages
| Pkg | Item | Status | Evidence / path |
|---|---|---|---|
| A | Audit of open PRs and code vs main | IMPLEMENTED | Only open PR is #103 (docs). Hard delete of products is intentionally not built (archive/remove-from-menu and guarded image cleanup exist: `publication-governance-d1.mjs`, migration 0045) |
| B | Public-boundary security acceptance | TESTED (local) | `cloudflare/rehearsal/public-security-acceptance.test.mjs`, 6 tests, 19/19 with the existing boundary tests; added to the mandatory CI step in `local-acceptance.yml`. Hosted result pending this PR |
| C | Beginner-first onboarding and mobile | TESTED (earlier, synthetic) | Browser acceptance on Chromium/Firefox/WebKit (`scripts/final_acceptance.py`, `r02_visual_capture.py`), hosted `browser` job green on main. Real-device review BLOCKED |
| D | Reproducible build and manifest | IMPLEMENTED/TESTED for staging | `scripts/staging_package.py`, release-package CI; a **production** pin must be generated from the reviewed merge commit (gate 4 of `TCDC-PUBLIC-ACCESS-01.md`) — BLOCKED on owner release gate |
| D | Backup and forward-fix | IMPLEMENTED (staging) | Verify-only run 52001962131 recorded a verified backup (132 tables, 281 rows) and Time Travel bookmark. Production backup procedure not executed |
| E | OD-01–08 register | IMPLEMENTED (proposals) | Section 4. All OWNER APPROVAL REQUIRED |
| E | Verification-badge criteria | IMPLEMENTED (proposal) | Section 5 |

## 3. Security acceptance matrix (public-production-v1, real route table, real D1)
| Required coverage | Covered by | Status |
|---|---|---|
| Anonymous discovery / storefront | test 1; `menu-storefront`, `mvp-journey` | TESTED |
| Registration and login | tests 2–3 (same-origin 201; cross-site, no client IP refused) | TESTED |
| MFA enrolment, enforcement, recovery | test 3 (enrolment-only session has no business authority); `merchant-mfa`, `mfa-enforcement`, `account-recovery` | TESTED |
| Cross-tenant denial | test 4; `identity-publication-stock`, `mvp-journey` | TESTED |
| Admin / publication-approval authorization | test 5; `publication-governance`, `institutional-admin-access` | TESTED |
| CSRF | tests 2, 5, 6 (cross-site origin and Sec-Fetch-Site refused even with a valid token; nothing written) | TESTED |
| Session expiry and revocation | test 4; `session-policy`, `session-resume` | TESTED |
| Orders, requests, tracking | test 6; `order-http`, `commerce-lifecycle`, `mvp-journey` | TESTED |
| Abusive registration / login | tests 2–3 (429 after the window; refused attempts create no account) | TESTED |
| Production namespace/environment isolation | `production-access`, `public-access`, `environment-isolation` | TESTED |
| Privileged routes without the Access gate | tests 5 and `public-access` (platform/institutional routes deny merchant and anonymous callers) | TESTED |

**Findings (no code changed; for owner review)**
1. `GET /api/v1/institutional/status` is anonymous by design and returns two booleans. Test pins it to exactly two booleans. Consider whether to keep it public.
2. Invalid, expired, revoked and cross-tenant tokens all return 404, not 401. This hides existence; clients must treat 404 on a business route as "sign in again".
3. `PUT /platform/free-onboarding` with a merchant token returned 400 for invalid values (value validation ran before authorization). It never succeeded. RESOLVED in PR #106: authorization now runs first and a regression test pins it. The shared request decoder still checks required and allowed key NAMES for every route before authentication; that is a global convention that discloses only the documented field list and was deliberately left unchanged.
4. Rate-limit buckets are keyed by pseudonymous client IP: shared networks share a limit.

## 4. Decision register OD-01–OD-08 (updated with the Owner's recorded decisions, issue #104, 2026-12-27)
Recording is not evidence of technical completion; no gate is closed and nothing is activated. Full wording and consequences: `docs/TCDC-OWNER-DECISION-SHEET-01.md` (PR #103).
| ID | Recorded decision | Status | OWNER APPROVAL REQUIRED / open |
|---|---|---|---|
| OD-01 | Cloudflare infrastructure, GitHub Actions primary (prior authorization) | DECIDED | signed ratification record |
| OD-02 | USD 0 monthly budget; automatic Cloudflare placement subject to privacy | DECIDED | free-tier hard stop and alerts; privacy review of placement; no overage authorized |
| OD-03 | All supported industries | DECIDED | pilot cohort definition |
| OD-04 | tentaship.uk is the public production domain (Owner correction, comment on PR #103; supersedes the earlier tentaship.com instruction) | DECIDED | public activation is a separate recorded release action; owner-only Access stays until then; staging and unrelated infrastructure preserved |
| OD-05 | Free onboarding, unlimited listings subject to capacity | DECIDED | live limit still 50; raising it is an operator policy change not yet made |
| OD-06 | Offline payments only | DECIDED | wording review |
| OD-07 | In-app and email support; review and retain existing retention where compliant | PARTIAL | support email address; retention compliance; legal text review |
| OD-08 | Controlled merchant pilot | PARTIAL | release targets, cohort size, rollback authority |

## 5. Proposed verification-badge criteria (for owner review; administrator decision only, independent of publication approval)
1. Business identity matches its published name and category by an operator check (no document stored in this system).
2. A working contact method that the operator has confirmed out of band.
3. A physical location or service area stated and plausible for the operating model.
4. At least one approved, published menu with real prices and no misleading claims.
5. No unresolved reports or support cases of a serious class.
6. Review date shown; the badge expires after a set period (proposal: 12 months) and can be revoked with a recorded reason.
Badge never implies payment verification, quality guarantee or legal compliance.

## 6. Release checklist (public activation) — none executed
1. Owner records OD-01 to OD-08. 2. Legal review of terms/privacy/help; support address live. 3. Production pin and bundle checksum from the reviewed merge commit. 4. Production D1 backup plus 46 receipts verified; R2 private. 5. Deploy new Worker with Access still enabled; verify version and bindings. 6. Hosted tests green on merge commit, including the new security acceptance test. 7. Independent review of routing, origin logic, tenant boundary. 8. Real-device and accessibility acceptance. 9. Separate recorded action to widen access; verify discovery, signup, publication, customer request, protected endpoints and headers. 10. Rollback: forward-fix only, never below the MFA baseline; keep Access policy reversible.

## 7. Outstanding owner actions
Staging acceptance run (checklist `TCDC-STAGING-ACCEPTANCE-03-CHECKLIST.md`); rotate the exposed staging password; decisions in section 4; confirm production Worker version; legal, translation and device/accessibility reviews; support channel.

## 8. Final recommendation
**NO-GO** for public launch. Reasons: no owner decisions recorded, legal text DRAFT, no real-device or accessibility acceptance, no independent security review, production Worker version unverified by me, no production release pin. Safe to continue: restricted owner-only operation and staging acceptance.
