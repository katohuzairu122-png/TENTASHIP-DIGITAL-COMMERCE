# TCDC-STAGING-ACCEPTANCE-03 — Owner-executed synthetic acceptance (release 77a3578, Worker c58c41a9)

Status: **PREPARED — OWNER EXECUTION REQUIRED. NOT PERFORMED.** Supersedes the walkthrough in `TCDC-STAGING-FINAL-02-ACCEPTANCE.md` for the 0046 release. Production NO-GO.

## Verified before this checklist (hosted evidence, read-only)
Verify-only run 52001962131 (2026-12-27): live Worker `c58c41a9` read from the authenticated Worker; ledger 46 receipts equal to pinned bytes; 4 profiles / 2 MFA factors; 33 assets; backup verified (132 tables, 281 rows). Nothing was changed.

## Rules
- Base `https://commerce-staging.tentaship.com`, behind Cloudflare Access (the one authorized tester signs in on every device or private window).
- Synthetic data only: no real names, phone numbers, addresses or payments. Never reuse the previously exposed staging password; set a new one for any new test account. Do not paste tokens or recovery codes into reports.
- Use a NEW synthetic merchant account and business, so the 4 existing profiles and 2 MFA factors stay untouched (verify the counts are 5 and 3 afterwards, or unchanged if you reuse accounts).
- Mark each row PASS / FAIL with a screenshot or note. Failures are logged as defects; nothing is fixed or redeployed without a new authorization.

## A. Access and platform
| # | Check | Expected |
|---|---|---|
| A1 | Open any link signed out of Access | Access sign-in page; no app content |
| A2 | workers.dev URL | does not serve the app |
| A3 | `/api/v1/health` after Access | healthy; no secrets in the body |
| A4 | Staging / TEST label | visible on every shell |

## B. Merchant (desktop and 360–414 px phone)
| # | Check | Expected |
|---|---|---|
| B1 | Register, sign in, enrol TOTP | enrolment mandatory; wrong code rejected; recovery codes shown once |
| B2 | Session policy | idle sign-out near one hour; revoke-all and location retirement ask for the password again |
| B3 | Add business and location | wizard screens; default location cannot be retired |
| B4 | Catalogue | picture-first form; up to 5 photos per item; remove a photo only detaches it; four items saved |
| B5 | Review and publish | first publication and first complete menu need operator approval; item, price and stock edits do not |
| B6 | Menu tab | copy link, download QR, WhatsApp share, sandboxed preview |
| B7 | Settings hub | grouped Business / Communication / Management rows; contacts, hours, Account settings |
| B8 | Mobile layout | no horizontal scroll, nav readable at 320/360/390 px, sign-out and back reachable |

## C. Customer
| # | Check | Expected |
|---|---|---|
| C1 | `/discover` and `/shop/<id>` | only approved, published items; prices like `UGX 150,000`; no stock numbers; drafts absent |
| C2 | Gallery | swipe and zoom; same-origin images only |
| C3 | Enquiry, offer, accepted quote checkout | only an ACCEPTED quote converts; cash only; submitted order, no payment or stock allocation |
| C4 | Collection and delivery | fee and conditions shown before consent; location only after consent |
| C5 | `/track-order`, `/track-request` | key never in URL; lifecycle matches the merchant view; receipt does not claim verified payment |
| C6 | Report and support case | report stores no reporter identity; case follow-up works with the one-time key |
| C7 | `/help` | legal text shows the DRAFT banner |

## D. Isolation and negatives
| # | Check | Expected |
|---|---|---|
| D1 | Second business account | cannot see the first business's drafts, orders or locations |
| D2 | Withdrawn item or business | no longer reachable by link or QR |
| D3 | Payments | no payment prompt anywhere |

## E. Institutional (separate credential domain)
| # | Check | Expected |
|---|---|---|
| E1 | Platform sign-in with named MFA | merchant sessions give no institutional authority |
| E2 | Publication review and verification badge | decisions need a named-MFA operator; badge is independent of publication approval |

## Reporting and closure
Return the PASS/FAIL table, screenshots without tokens, and the final counts of profiles and MFA factors. Open items that this checklist cannot close: physical-device and WCAG review, fr/ar translation review, legal text review, support channel and verification criteria, retention (OD-07), staging password rotation. Production remains NO-GO.
