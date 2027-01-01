# TCDC-CUSTOMER-ORDER-R01 — Block 1: baseline and gap proof

Status: IMPLEMENTED — VALIDATION PENDING (local synthetic only; hosted CI not run on this branch yet). No product code, migration or deployment changed.

## Purpose
Measure what the existing commerce engine already does against the Customer Ordering PDD (R01A–O) before building anything, so later blocks change only real gaps and never duplicate working modules.

## Method
- `scripts/customer_order_baseline.sh <evidence dir> [chromium firefox webkit]` starts a fresh local synthetic Worker per browser (`scripts/r02/serve.mjs approved seed checkout`, loopback only) and runs `scripts/customer_order_baseline.py`.
- The script walks one real journey on a 390×844 phone viewport: Discover → published menu → basket → server estimate → checkout (cash on collection) → order → tracking → merchant sign-in → Orders workspace → accept → customer sees the update.
- **ENGINE** checks are behaviour the PDD says to reuse; a failure is a regression and exits 1. **GAP** checks record PDD expectations not (yet) met; they never fail the run.
- Timings are single-run loopback measurements on a synthetic page: they are not production, network or load figures and are not compared to the PDD targets as evidence.

## Result (2027-01-01, Chromium, Firefox and WebKit from the sandbox browsers)
ENGINE 9/9 passed in all three browsers. No page errors.

| PDD block | Finding | Kind |
|---|---|---|
| R01A | Discover shows category shortcuts. Business cards are **not covered** (the fixture business is not discovery-listed) | MET / not covered |
| R01B | Menu shows items, prices, images; images are lazy-loaded | ENGINE / MET |
| R01B | **Menu page has no add-to-basket button** (View item / Ask availability only); adding to a basket happens on the separate compare page | GAP |
| R01B | No pagination or windowing (only 4 seed items, so not measured) | GAP / not measured |
| R01C | Basket changes are local (no API call on add); estimate is server-side and reserves nothing | ENGINE |
| R01D | Order is created once: submitted, payment unrecorded, cash only | ENGINE |
| R01D | **Basket, estimate, checkout and confirmation share one page** (`/shop/{id}/checkout`); only tracking is separate. PDD wants separate pages | GAP |
| R01D | Technical wording: "Prepare guest checkout estimate", "Submit order request" | GAP |
| R01G | **No customer order list** (tracking is per order, per tab). Needs an Owner decision: accounts vs same-device list | GAP |
| R01H | Tracking opens from the confirmation with a five-step timeline (received, confirmed, preparing, ready, completed) | MET |
| R01I | Orders workspace uses the signed-in business; no token or business ID entry; New / Confirmed / Processing / Completed / Cancelled filters; Accept works | ENGINE |
| R01I | Raw state words ("rejected", "cancelled", "Payment: unrecorded") appear in the Orders view (Firefox does not render the option text, so the flag is browser-dependent) | GAP |
| R01J | Customer tracking shows a dated Updates entry after the merchant accepts | MET |

Loopback timings (ms, Chromium / Firefox / WebKit): menu load 80/174/596, add to basket 57/196/118, estimate 109/158/113, submit order 119/266/217, tracking navigation 67/112/64, merchant Orders tab 322/409/460.

## Existing engine coverage re-run for this block (local node tests, all pass)
`order-submit` 1/1, `order-allocation` 1/1, `order-http` 1/1, `menu-storefront` 4/4, `commerce-integrity` 3/3, `atomic-commerce` 3/3. Other tests cover idempotency, stale revisions, tampering, stock races and cross-tenant access; they were not re-run individually here.

## Not covered by this block (still to prove)
Quotation journey presentation, service-booking journey (needs a service fixture), collection/delivery in the new page structure, basket recovery after navigation, stale-price and stock-conflict handling **in the browser**, unanswered-order merchant reminder, merchant role refinements, mobile/desktop screenshots beyond the two evidence images, hosted CI, physical devices.

## Owner decisions needed before the matching blocks
1. Customer order list: same-device list (recommended, no accounts) or customer accounts (new identity engine).
2. Extra merchant roles (cashier, preparation staff, delivery representative): not in the current permission matrix; PC-05 forbids adding staff privileges without ratification. Recommended: defer.
3. Customer notifications: in-app only (recommended). Email or push needs customer contact data, a provider and spend authorization.

## Recommended next block
Block 2 — separate, addressable product, basket and checkout pages with a direct add-to-basket action and plain wording (R01B/C/D), reusing the existing basket, estimate and order endpoints. It edits `menu-page-d1.mjs` and `commerce.js`; start after PR #163 (R04) merges to avoid overlapping edits.

No production, staging, migration, payment or external change was made.


## Block 2 (R01B) — direct add-to-basket on the menu (IMPLEMENTED — VALIDATION PENDING)
- The menu card shows **Add to basket** only for plain, priced, available products while ordering is genuinely open (same eligibility the checkout page enforces; `orderingOpen` shares one query with the basket page). Items with options, made-to-order, sold-out, quote-only and services keep View item / Ask / Request offer.
- Adding writes the same `sessionStorage` basket the checkout page reads (no API call, no stock hold, no personal data); the Basket tab shows a count and opens the checkout basket. The server still re-prices every line at estimate time.
- Not included: product and checkout on separate pages and plain wording (block 3); pagination/windowing of large menus (R01B-3 stays an open gap: needs a large-catalogue fixture to measure before building); options picker on the menu.
- Evidence (local synthetic): new `menu-basket-render.test.mjs` 3/3; baseline ENGINE 10/10 in Chromium, Firefox and WebKit; `menu-storefront` 4/4, `commerce-integrity` 3/3, `atomic-commerce` 3/3, `native-worker` 2/2, `pwa-assets`, `route-audit` pass. Hosted CI and physical-device checks pending.
- Risk: an older page with a basket stored under the same endpoint and publication version is merged, not overwritten (by entry and quantity); a publication change resets it by key, as before.
