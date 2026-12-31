# TCDC-MERCHANT-UX-R03 — Completion report (provisional, local synthetic)

Status: **IMPLEMENTED — VALIDATION PENDING.** Nothing is deployed. Production and staging are unchanged. No migration (0001–0049 intact). Billing impact: none (no new infrastructure).

## Block status
| Block | Owner of work | Status |
|---|---|---|
| R03A loading animation | ChatGPT | IMPLEMENTED (not re-verified here) |
| R03B performance | ChatGPT | PARTIAL: no before/after measurements recorded |
| R03C navigation | ChatGPT | PARTIAL |
| R03D account source of truth | Claude | IMPLEMENTED |
| R03E business profile | Claude | PARTIAL: rename done; description and branding need migration 0050 |
| R03F catalogue cards | Claude | IMPLEMENTED (reordering not persisted; needs 0050) |
| R03G perspectives | Claude | IMPLEMENTED |
| R03H approval and decision notices | Claude | PARTIAL: derived from review records; stored notices and earlier ordering preferences need 0050 |
| R03I messaging | Claude | IMPLEMENTED |
| R03J locations and delivery | Claude | PARTIAL: merchant-pasted map link not stored (needs 0050) |
| R03K QR management | Claude | IMPLEMENTED |
| R03L account-wide notifications | Claude | IMPLEMENTED (in-app only; no push or email) |
| R03M hours and support | Claude | IMPLEMENTED (one window per day; no in-app support form) |
| R03N acceptance | Claude | this report |

## Evidence (local, synthetic, loopback)
- Browsers: UAT-04 batches 1–4, final_run, r02 (23/23) and direct02 (31/31) run in Chromium, Firefox and WebKit. Chromium: all pass. Firefox: all pass. WebKit: all pass after one test-script race fix (the inbox filter check ran before the menu existed; the script now waits for it; no assertion weakened). final_run reports 55 checks in Chromium and 54 in WebKit (one check differs by engine; WebKit result 54 of 54).
- Accessibility: `a11y-browser.test.mjs` runs axe-core (WCAG 2 A/AA and 2.1 A/AA tags) over sign-in, My businesses, Home, Catalogue, Menu, Messages, Settings and Account at 375 px, Pixel 7 emulation and 1280 px: 0 violations. A control proves the scanner flags a missing image alt. This is an automated scan, **not** a WCAG certification, keyboard or screen-reader review.
- Worker Node suite (`node --test cloudflare/rehearsal/*.test.mjs`, browser tests skipped): 266 tests, 246 pass, 1 fail, rest skipped. The failure is `trust-support.test.mjs` "help page is served" expecting the text "Draft policies"; the page now says "Policy pack v1.0. Owner-approved for activation". It fails identically on main `821143a` (checked), so it is not caused by R03. Hosted CI on the R03 commits was green. The test or the page wording needs an Owner decision (legal text must not be altered by the agent).
- Hosted CI: all 13 checks passed on 2f2d4ec, bfbf8f6 and d5d4077.
- Authorization, MFA and tenant isolation: the existing server suites (account-security, mfa-*, tenant tests inside the Node suite) pass; R03L's test proves another account's business never appears in notifications. No new authority was added except two owner-only rename routes (audited).

## Not done / open
- Android or any real device, physical printer, screen reader, keyboard-only audit, WCAG certification: NOT RUN.
- Before/after performance numbers for R03B: NOT RECORDED.
- fr/ar strings are unreviewed machine text.
- Migration 0050 (description and branding, catalogue order, stored decision notices, ordering preferences before approval, stored map link) needs an Owner decision and a coordinated staging pipeline re-pin; staging pipeline still ends at 49 receipts.
- PR #156 targets ChatGPT's branch; ChatGPT must merge it or the Owner retargets it to main. Staging deployment needs the merge, green CI, and the Owner's Environment approval.

## Commits (PR #156)
a4ce245, 287dc55, 24175ab, 972bfe3, 3eb29ad, 21fcd99, 9d56731, dd2df32, 66b27b1, a822695, 2738bef, b24fc2c, 4063f77, cd8d1a0, 2f2d4ec, bfbf8f6, d5d4077, plus the R03N commit.
