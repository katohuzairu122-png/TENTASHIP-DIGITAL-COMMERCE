# TCDC-FINAL-CLOSURE-01 — Consolidated closure report (provisional; no production change made)

Date 2026-12-27. Statuses: IMPLEMENTED, TESTED, BLOCKED (owner/external), DEFERRED. Nothing here approves a release; **final recommendation: NO-GO for public launch.**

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
3. `PUT /platform/free-onboarding` with a merchant token returns 400 (body validated before authorization). It never succeeds, but reordering to authorize first is a low-risk hardening to schedule.
4. Rate-limit buckets are keyed by pseudonymous client IP: shared networks share a limit.

## 4. Decision register OD-01–OD-08 (all OWNER APPROVAL REQUIRED; nothing below is approved)
| ID | Recommended decision | Consequence if approved | If not approved |
|---|---|---|---|
| OD-01 Stack | Ratify Cloudflare Workers/D1/R2, private GitHub, GitHub Actions primary; PostgreSQL stays rehearsal-only | RB-01 closes on architecture; migration paths stay D1 | Work continues but RB-01 stays open |
| OD-02 Budget/region | Monthly cap with alerts at 70% and 100%, named D1/R2 region | Budget alerts can be configured; capacity limits sized | No spend authority; staging only |
| OD-03 Pilot | 1–2 industries onboarded in person, named merchants, small cohort | Presets validated with real use (RB-08) | No pilot |
| OD-04 Domain/rollout | `tentaship.uk`; keep owner-only Access until launch gates pass; staged opening | Public activation becomes a recorded separate action | Domain stays restricted |
| OD-05 Free onboarding | Keep free onboarding, no prices; choose the listing limit (live policy value, 50 provisional) | RB-09 narrows to "no paid plans yet" | Limit stays provisional |
| OD-06 Payments | Offline cash declarations only for the pilot | RB-06 stays excluded | Any provider needs a new legal/financial review |
| OD-07 Legal/privacy/support | Professionally reviewed terms and privacy text, one monitored support address, retention per record class | `/help` DRAFT banner can be removed after review | Banner stays; public launch blocked |
| OD-08 Release rules | Daily D1 backup, forward-fix only (never below 0036/0037 MFA baseline), named approver, rollback owner | Release checklist (section 6) becomes binding | No release |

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
