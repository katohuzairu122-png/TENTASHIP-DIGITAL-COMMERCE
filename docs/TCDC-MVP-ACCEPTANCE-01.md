# TCDC-MVP-ACCEPTANCE-01 — Visual closure and staging acceptance preparation (provisional, local; nothing deployed)

Baseline: PR #95 (`eabcf14`) and PR #96 (`22612c7`) merged. Candidate source for this change: the commit that carries this document's parent code commit `83b061b`. Production: NO-GO.

## Classification
| Area | State |
|---|---|
| Development | Complete for this block (Stage A implemented, regression suites green locally) |
| Visual acceptance | PENDING — fresh local synthetic evidence at 320/360/390/768/1280 px; no physical-device or Owner visual review |
| Staging acceptance | PENDING — nothing executed; read-only inspection only |
| Production readiness | NOT APPROVED |

## Input note
`Tentaship_UI_Control_Corrections.pdf` was **not attached** to the session (only the R02 PDF is available). Stage A was implemented from the written Stage A requirements; if the PDF contains further corrections they are not applied.

## Stage A — changes
| # | Requirement | Implementation |
|---|---|---|
| 1 | No horizontally scrolling merchant navigation | `#simple-nav` is a six-column grid on phones (three columns below 360 px); `overflow:visible`; test asserts `scrollWidth <= clientWidth` and every primary destination visible at all five widths |
| 2 | Borderless three-dot, 44×44 | `.p-row .kebab`: no border, 44×44 minimum; asserted by measurement (border 0, ≥43.5 px) |
| 3 | Contextual action sheet | Existing sheet kept: edit, manage photos, stock, change picture, preview, sold-out/available, remove from menu, archive, duplicate, share; dims the page and sits above the tab bar; asserted per width |
| 4–5 | Settings as grouped rows with icon, label, chevron | Business settings = three groups **Business / Communication / Management**, each a list of `r02-row` rows; `.more-list` class kept for the existing acceptance selector |
| 6 | Less nesting/instructions/controls | Removed the intro paragraph, the "Counts at refresh" line and the duplicate "Manage catalogue" button; nested record borders flattened inside the merchant view |
| 7 | Consistent behaviour | One token set and row component across merchant, customer, administrator |
| 8 | Routes/permissions/APIs preserved | No route, permission, API or migration change |

**Defect found and fixed:** the phone tab-bar icons added in PR #95 were CSS `mask` data-URI images. The Worker's Content-Security-Policy blocks data-URI images, so the icons never appeared in the real app (they rendered only in an isolated file without CSP; computed styles looked correct, which hid it). Icons are now inline SVG elements created by `pcom-identity.js` (`navIcon`, `aria-hidden`), which CSP does not restrict. The screenshots in the earlier evidence package therefore showed no tab icons.

French/Arabic entries added for "Communication" and "Management" (unreviewed).

## Stage B — evidence
Fresh capture from this source, real Chromium, loopback synthetic worlds: `scripts/r02_visual_run.sh` (95 checks, all pass, widths 320/360/390/768/1280, every capture checks no horizontal overflow) and `scripts/customer03_run.sh` (52/52, mobile + desktop). Merchant screenshots are viewport shots (bottom bar visible); others are full page.

| # | R02 page | Route | Screenshots | Controls verified | Mobile | Remaining deviation |
|---|---|---|---|---|---|---|
| 01 | Registration & onboarding | `/merchant/personal` | `p01-register-*`, `p01b-business-type-*` | account creation, business type cards | no overflow 320–1280 | four-step wizard (reference fewer) |
| 02 | Merchant dashboard | `/merchant/personal` Home | `p02-dashboard-*`, `p02b-settings-*` | count tiles, Add product, three rows, nav without scroll, grouped settings | 320–1280 | six-item bar (reference four) |
| 03 | Product creation / actions | Products → Add product; three-dot sheet | `p03-add-product-*`, `p03b-action-sheet-*` | picture-first form, 44×44 borderless trigger, sheet actions | 320–1280 | editor differs from reference in detail |
| 04 | Customer storefront | `/store/{id}`, `/discover` | `p04-storefront-*`, `p04b-discover-*` | menu, search/category shortcuts | 320–1280 | accent templates keep own header colours |
| 05 | Basket & checkout | storefront Basket | `p05-basket-*` | basket, checkout dialog | 320–1280 | quotation-first dialog, not stepper |
| 06 | Order tracking | `/track-order` | `c3-*-2-order-confirmation`, `c3-*-3-order-confirmed` | status banner, steps | mobile/desktop only | not captured at 320/360/768 |
| 07 | Digital receipt | `/track-order` → receipt | `c3-*-3b-receipt` | receipt card, "not verified" wording | mobile/desktop only | same |
| 08 | Administrator dashboard | `/platform` | `p08-admin-dashboard-*` | live count tiles (named MFA) | 320–1280 | live data, not sample numbers |
| 09 | Publication approval | `/platform` Review centre | `p09-publication-approval-*` | real pending review | 320–1280 | one review, not five sections |
| 10 | Help & Safety | `/help` | `p10-help-*` | five rows, case card, draft banner | 320–1280 | legal text DRAFT |
| 11 | Announcements | `/platform` | `p11-announcement-*` | preview | 320–1280 | audience select, not radios |
| 12 | Operational health | `/platform` | `p12-health-*` | measured rows | 320–1280 | R2 "not measured" |
| 13 | End-to-end workflow | `/platform` lifecycle | `p13-lifecycle-*` | seven rows (informational) | 320–1280 | static list |

Menu interactions, three-dot sheets, settings navigation, storefront and administration are covered by the capture checks above and by the existing acceptance suites (below).

Contrast (computed from the CSS tokens, WCAG 2.x ratio; token pairs only, not a page audit): text/card 10.78, text/background 13.75, muted/card 5.35, muted/background 6.83, muted/card-2 4.64, accent/card 6.81, accent/background 8.70, dark text on accent 8.87 — all ≥ 4.5:1.

## Stage C — release integrity
- Pinned source `eabcf1432e579ebc372b901146863f4d50a9652c`: package rebuilt twice → bundle SHA-256 `203ea43c3ad5ecba757f0523cdc55c16def44a295a35dc48df8fb74fdca75f62` both times (matches the pin); `verify_release_package.py`: PASS (46 migrations, 33 assets). Migration 0044/0045/0046 SHA-256 equal the pin file.
- **This change alters the release source:** from candidate `83b061b` the Worker bundle hash is still `203ea43c…`, but three served assets differ (`i18n-messages.js`, `merchant.css`, `pcom-identity.js`) and the source commit differs. Per the directive the pin (`SOURCE_COMMIT`) must be updated by a **separate reviewed PR after this one merges**, from the merge commit. This PR does not edit `RELEASE.pin`. Never deploy a bundle/asset set that does not match its pin.
- Regression (local): Python 623 tests OK; Node 145 pass/0 fail; JS contract 36/36; i18n 6/6; UAT-04 batch 1 30/30 in Chromium, Firefox, WebKit, batches 2–4 no FAIL (Chromium); final acceptance 55/55; customer03 52/52; MVP Help acceptance ALL PASS; attendance run unaffected. Hosted GitHub Actions: see the PR.

## Stage D — staging read-only inspection (2026-12-26)
Read-only `SELECT` through the Cloudflare D1 connector against `tentaship-commerce-db-staging` (account INFINICUS LLC, id `124c227f-…`):
- `schema_migrations`: **43 receipts**, `0001_foundation.sql` … `0043_free_onboarding.sql`. All 43 sha256 equal the repository migration files (0 mismatches). Matches the expected 43; no discrepancy.
- 123 tables, 118 triggers. `pcom_location_retirements` and `free_onboarding_policy` present (0042/0043); no 0046 objects present; consistent with a ledger at 0043.
- No write, binding, deployment, Access or DNS call was made. Backup/restore capability, bindings, secrets and Access were **not** re-inspected in this block (the connector cannot read them); they remain as recorded in the FINAL-01A/B preflight and must be re-verified by the Owner run (`scripts/staging-exec-final/00_preflight.sh`).
- Prepared (not executed): ordered migrations 0044 → 0045 → 0046 (hashes above), deployment and forward-fix rollback per `docs/TCDC-STAGING-FINAL-01CD-RUNBOOK.md`, synthetic acceptance per `docs/TCDC-STAGING-FINAL-02-ACCEPTANCE.md`. The Worker must not be rolled back past 0036/0037 once MFA factors exist.

## Stage E — production protection
No production deployment, DNS, R2 public access, migration, payment, subscription or onboarding action. Production D1 `tentaship-commerce-db-production` and R2 `tentaship-commerce-media-production` untouched (the D1 list call only read names/ids).

## Remaining blockers
Physical-device and screen-reader testing; WCAG audit (only token contrast computed); fr/ar review (RTL not visually verified in the dark theme); legal text review (DRAFT); support contact channel and verification criteria; retention (OD-07); staging execution (Owner authorization); hosted staging acceptance; production NO-GO.

## Owner authorization required
1. Merge this PR, then authorize a pins-only PR for the merge commit.
2. Explicit authorization to run the staging sequence (backup, 0044–0046, Worker deploy, synthetic acceptance). None is given by this document.
