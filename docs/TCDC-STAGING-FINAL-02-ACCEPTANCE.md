# TCDC-STAGING-FINAL-02 — Synthetic acceptance checklist (Owner-executed; NOT YET PERFORMED)

Status: **PREPARED — OWNER STAGING ACCEPTANCE REQUIRED**. The staging site is behind Cloudflare Access with one authorized tester; the agent has no sign-in and does not use any exposed credential, so this walkthrough is run by the Owner. Executable evidence the agent can state today: hosted CI journeys on `a623e4f` (Miniflare, not the live site) and, after deployment, `04_verify.sh` (unauthenticated denial, schema and version checks). Synthetic data only (`docs/fixtures/staging-acceptance-fixture.json`: "Demo Cafe (SYNTHETIC)", four items incl. one quote-only, fictional WhatsApp number in the 555-01xx range, delivery zones Near 500 / Far 900 minor units). No real customer data, payment, e-mail or paid API.

## Preview links (valid only after FINAL-01D succeeds; all behind Access)
Base `https://commerce-staging.tentaship.com`
| Link | Use |
|---|---|
| `/merchant/personal` | merchant sign-in, MFA enrolment, profile, picture-first item entry, Menu tab, contacts and delivery zones |
| `/merchant/orders` | order and request queue, offers, conversion, fulfilment |
| `/merchant/finance` | offline receipt declaration |
| `/s/<alias>` | customer storefront (alias you choose, suggested `demo-cafe`) → redirects to `/shop/<id>` |
| `/discover` | discovery of published businesses |
| `/transactions`, `/track-order`, `/track-request` | customer lists and tracking with the private key |
| `/api/v1/health` | liveness (after Access) |
Customer steps use a second device or private window; Access still applies (the single authorized tester signs in on each).

## Journey (mark each PASS / FAIL with a screenshot or note)
| # | Scenario | Expected |
|---|---|---|
| 1 | Merchant registration and MFA | account created; TOTP enrolment mandatory at next sign-in; wrong code rejected; recovery codes shown once |
| 2 | Picture-first catalogue entry | *Add an item* opens first; a synthetic 480×320 image previews; four items saved; advanced settings collapsed |
| 3 | Customer menu and discovery | published items only; **no stock numbers**; draft items absent; business appears in `/discover` only when published |
| 4 | Enquiries and internal messaging | WhatsApp tap names the item; leaving-Tentaship notice appears before anything opens; request thread (≤50 messages) shows messages in order |
| 5 | Price offer and counteroffer | merchant offer visible to customer; acceptance recorded; a counteroffer does not become an accepted quote |
| 6 | Accepted quotation checkout | only an ACCEPTED quote converts; current terms consent separate; cash only; submitted order created; no payment, no stock allocation |
| 7 | Collection and delivery | both modes selectable; Near/Far fee and conditions shown before consent |
| 8 | WhatsApp links | `wa.me` link built from the fixed template; no claim of delivery |
| 9 | Google Maps and consent-based location | directions link works; location shared only after explicit consent or skipped; coordinates never on a public page; merchant's open of the location is audited |
| 10 | Preparation → dispatch → completion → tracking | merchant accepts, prepares, readies, dispatches, completes; customer sees the same lifecycle at `/track-order`; offline receipt recorded without any claim of settlement |
| 11 | Mobile usability | 360–414 px width: no horizontal scroll, tap targets usable, sign-out and back always reachable, staging label visible |
| N1 | Negative | unauthenticated access to every link is stopped by Access; workers.dev URL does not serve; another profile cannot see this business; cash-only, no payment prompt |

## Reporting
Send me the PASS/FAIL table and any screenshots (synthetic data only, no tokens). Failures are logged as acceptance defects; I do not fix or redeploy without a new authorization. After your review mark the outcome as OWNER ACCEPTED, OWNER ACCEPTED WITH DEFECTS or REJECTED. Browser/WCAG certification is not claimed by this checklist.
