# Staging acceptance checklist — migration 0050 (R03 closure)

Status: PREPARED. Run by the Owner on restricted staging with a synthetic account. Nothing here is evidence until the results table is filled in.

## Facts recorded before acceptance (automated, not a substitute for the checks below)
- Deploy run `53084162625` on `191ac0a`: migration 0050 applied, 50 receipts, foreign-key check clean, Worker `daa5e076` live (previous `ec89d0cc`), no unauthenticated 200.
- Read-only database check afterwards: 50 receipts, 8 profiles, 4 MFA factors (none lost), 6 new 0050 objects, 0 decision notices (no backfill).
- Rollback is forward-fix only (MFA factors exist); never re-promote a Worker older than 0037. 0050 is additive.

## Ground rules
- Use a synthetic merchant account and business only. No real customer data, no real maps link to a private address.
- Do not switch on payments. Ordering may be switched on only where the checklist says so, on the synthetic business.
- Note every result as PASS / FAIL / NOT RUN with the device and browser. A FAIL is reported with the screen and exact wording; do not retry until it is recorded.

## A. Public profile (R03E) — More › Business profile
| # | Step | Expected |
|---|---|---|
| A1 | Sign in as the business **owner**, open the business, More › Business profile. | A "Public profile" card with "Short description (shown on your menu page)" and "Accent colour" (Teal (default), Green, Blue, Purple, Orange). |
| A2 | Enter a description of 300 characters or fewer, choose Blue, save. | "Public profile saved." Reloading the page shows the same values. |
| A3 | Enter more than 300 characters and save. | Refused with a plain message (up to 300 characters); nothing saved. |
| A4 | Enter `<b>bold</b>` in the description and save. | Saved as plain text; the public menu shows the characters literally, not bold. |
| A5 | Sign in as a **manager** (or staff) of the same business. | The Public profile card is not editable (owner only). |
| A6 | Open the public menu page for a published catalogue (anonymously, private window). | Description appears under the business name; buttons and filters use the chosen accent. A draft or unpublished change never appears. |

## B. Map link (R03J) — More › Contact
| # | Step | Expected |
|---|---|---|
| B1 | Enter `https://evil.example/maps/x` in "Google Maps link (optional)", save. | Refused: only a Google Maps link starting with https:// is accepted. |
| B2 | Enter `http://maps.app.goo.gl/x` (http, not https). | Refused. |
| B3 | Enter a valid `https://maps.app.goo.gl/...` or `https://www.google.com/maps/...` link, save. | Saved. The profile description and accent from A2 are unchanged. |
| B4 | On the public business page, use the location/directions button (only if the owner has made the address public). | It opens the saved link, with the leaving-Tentaship notice. With the field emptied, the automatic link is used again. |

## C. Catalogue order (R03F) — Catalogue tab
| # | Step | Expected |
|---|---|---|
| C1 | With two or more catalogues, open Manage on the second card, choose "Move earlier". | The card moves up at once and the order is still the same after reload and after signing out and in. |
| C2 | "Move later" on the first card. | Moves down; order persists. |
| C3 | Sign in as another synthetic business owner. | Their catalogue order is unaffected. |

## D. Decision notices (R03H) — needs a platform administrator
| # | Step | Expected |
|---|---|---|
| D1 | Submit a publication review for the synthetic business, then (as a named-MFA administrator on /platform, not the same person) decide it: approve, request corrections, or reject. | — |
| D2 | As the merchant, open the business Home and Menu. | A "New review decisions" notice shows the outcome in plain words, with a date. The administrator's written reason is **not** copied into the notice. |
| D3 | On My businesses, check the combined notification list. | The decision is listed with the business name and opens the right tab. |
| D4 | Select "Mark as read". | The notice disappears and stays gone after reload; another user of the same business still sees it until they mark it. |
| D5 | Check earlier decisions made before the deploy. | No notices for them (no backfill) — expected, not a defect. |
| D6 | After approval, check the catalogue. | It is **not** published automatically. |

## E. Ordering preference (R03H) — Menu tab
| # | Step | Expected |
|---|---|---|
| E1 | As owner, before business approval, open Menu. | "Ordering preferences" with the switch "I want to accept order requests" and the sentence that this only records a wish. |
| E2 | Turn it on and save. | Saved. Ordering is still **off**; customers cannot send orders. |
| E3 | After approval, use the normal ordering switch. | Ordering can be switched on only through the existing gated control; the wish never enables it by itself. |
| E4 | Concurrent edit: change the preference on two devices, save in the second after the first. | A plain message that the setting changed on another device; reopen and retry. |

## F. Regression spot checks
- Sign-in with MFA, sign-out, session resume after reload.
- Add a product, publish, view the public menu, place and track a synthetic order request if ordering is on.
- Messages, Orders, Locations and QR screens open without errors; no uncaught error on the browser console.
- Anonymous visit to a staging page still gets no 200 without Access (already confirmed by the pipeline).

## G. Accessibility and device (not certified by any test)
On a real phone and a desktop browser: keyboard reach and visible focus on the new controls, screen-reader names for the switch and the accent select, text still readable at the largest text size, no horizontal scroll at 360 px. Report findings; this checklist does not grant WCAG certification.

## Result record
| Item | Result | Device / browser | Notes |
|---|---|---|---|
| A1–A6 |  |  |  |
| B1–B4 |  |  |  |
| C1–C3 |  |  |  |
| D1–D6 |  |  |  |
| E1–E4 |  |  |  |
| F |  |  |  |
| G |  |  |  |

## After acceptance
Production is a separate step: it stays pinned to 0049 until these results are recorded, the Owner approves, and the production pipeline is re-pinned and run through its own gates. Production NO-GO.
