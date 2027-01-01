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


## Block 3 (R01D/H) — plain checkout wording and labelled steps (IMPLEMENTED — VALIDATION PENDING)
- The personal-storefront checkout page (Worker) now reads as three labelled steps: **Step 1 of 3: Your basket**, **Step 2 of 3: How to get it, and your total**, **Step 3 of 3: Your details and order**. Buttons: *Review my total*, *Place order*, *Check my order*, *Cancel my order*; link *Track my order*; confirmation link *See my order*.
- Plain order status after submission (Waiting for the business to confirm / Confirmed / Being prepared / Ready / Completed / Cancelled) replaces "Fulfilment: pending · Payment: unrecorded"; payment is stated as "pay the business directly". The private tracking key is still shown once to save.
- Unchanged: element IDs, endpoints, consent, idempotency, server-side pricing, state names. Server error codes are not shown to customers.
- **Not done:** basket, total, details and confirmation are still one page (R01D-2 stays an open gap; splitting into separate routes needs its own design because the basket, recovery and idempotency logic share state). The Python fallback page and the older `/commerce/store` page keep their wording. Tracking page and merchant Orders wording (R01I-1) are untouched.
- Evidence (local synthetic): baseline ENGINE 10/10 on Chromium; R01D-1 now MET; node tests menu-storefront, menu-basket-render, native-worker, order-http, mvp-journey and Python test_pcom_b05 / test_orders pass. Hosted CI, Firefox/WebKit rerun and devices pending.


## Block 4 (R01G) — same-device My orders (IMPLEMENTED — VALIDATION PENDING)
- Decision applied: Owner accepted the same-device list (no customer accounts). Nothing is stored on the server; the list exists only in the customer's own browser.
- At checkout a box **"Keep this order in My orders on this device…"** is **ticked by default** (plain warning that anyone using the device could see it). When ticked, the order reference and private tracking key are saved in this browser's `localStorage` (`tcdc-my-orders`, at most 20, newest first). **This is a deliberate, disclosed relaxation of "tracking key only in the tab's sessionStorage"; the default (ticked) is an Owner decision: flip the attribute in `storefront-commerce-d1.mjs` to make it opt-in.**
- `/track-order` shows **My orders on this device**, grouped Active / Completed / Cancelled or declined; tapping opens the order without re-entering the key; each order can be removed, and **Forget all orders on this device** clears the list. Orders no longer available are listed separately. Status is fetched with the saved key only (4 at a time), no cookies, no account, no new route, no migration.
- Not included: cross-device access, server-side order history, order list for the QR-only menu without a checkout, email/SMS. Clearing browser data loses the list (the customer still has the reference and key from the confirmation).
- Evidence (local synthetic): baseline ENGINE 12/12 on Chromium, Firefox and WebKit (adds my-orders-open, my-orders-forget; R01G-1 MET). Node and Python regression tests listed for block 3 still pass, plus pwa-assets and route-audit. Hosted CI, shared-device behaviour and physical devices pending.


## Block 5 (R01J) — in-app reminders (IMPLEMENTED — VALIDATION PENDING)
- Decision applied: **in-app only** (no email, SMS or push; those need a provider, customer data and spend, which are Owner decisions).
- **Merchant:** every new order in the Orders tab shows *Waiting for your answer: N min/h/d*. After **30 minutes** (PROVISIONAL threshold, constant `OVERDUE_MINUTES`; Owner to confirm) the card adds *Please reply soon* and the Orders tab (and Home, when new orders exist) shows a banner *New orders waiting over 30 minutes for your answer: N*, with the statement that reminders appear only while the app is open and nothing is sent by email, SMS or push.
- The reminder is **derived at read time** from the order's own creation time: nothing stored, scheduled or sent, no migration, no polling added (the existing 30-second Orders refresh re-evaluates it). Because nothing runs in the background, a merchant who never opens the app sees nothing: this is not a guaranteed alert.
- **Customer:** the tracking page already lists dated status updates. *My orders* now also flags an order as **Status updated** when its status differs from the last one the customer opened on this device (except the order currently open).
- fr/ar strings for the four new sentences are unreviewed.
- Evidence (local synthetic): baseline ENGINE 15/15 on Chromium, Firefox and WebKit (adds order-waiting-age, order-overdue-reminder, my-orders-updated; the 31-minute rule is proven by moving the page clock, not by waiting); `i18n-dictionaries` 6/6 (every wrapped literal is in the catalogue); menu, native-worker, mvp-journey, pwa-assets and route-audit tests plus Python test_uat_final_r01 / test_rfinal_shell pass. One Firefox run flaked on a re-render race in the test; the test now waits for the full text. Hosted CI and devices pending.
- Not included: reminders for quotation and booking requests (they already appear in Messages as *Needs reply*), merchant sound/vibration, escalation, push.


## Block 6 (R01K) — measured performance (IMPLEMENTED — VALIDATION PENDING)
**Method.** `scripts/customer_order_perf.sh <dir> [extra items] [runs]` starts a fresh local synthetic Worker (optionally with `R02_EXTRA_ITEMS=N` extra products) and measures the customer pages in Chromium on a 390×844 viewport, median of 3 runs: *loopback* (no throttling), *cpu-4x* (4× CPU slowdown) and *slow-4g* (150 ms RTT, 1.6 Mbit/s down, 4× CPU). **These are single-machine synthetic figures. They are not Lighthouse, real-device, production-network or load results, and the local server does not compress responses.**

**Finding 1: the menu size is bounded.** A catalogue accepts at most **200 entries**, so 194 items (4 + 190) is the worst-case published menu.

| Page (median, ms) | 4 items: loopback | 4 items: slow-4g | 194 items: loopback | 194 items: cpu-4x | 194 items: slow-4g |
|---|---|---|---|---|---|
| Menu DOMContentLoaded | 73 | 752 | 76–97 | 165 | 2,190 |
| Menu LCP | 176 | 972 | 172–204 | 248 | 1,180 |
| Checkout DOMContentLoaded | 41 | 733 | 56 | 76 | 1,232 |
| Track order DOMContentLoaded | 36 | 660 | 33 | – | 657 |

- Menu HTML: 8.7 KB (4 items) → **288 KB uncompressed for 194 items** (2,573 DOM nodes). **gzip -9 gives 20.7 KB (13× smaller)** on the saved page; Cloudflare compresses text responses, but that was **not measured end to end here**.
- The 194-item slow-4g figure (2.2 s) is dominated by transferring 288 KB uncompressed, not by script: the same page at 4× CPU with no network limit is 165 ms. With compression the transfer share should fall sharply (estimate, not measured).
- Interactions at 4× CPU on the 194-item menu: add to basket ≈ 120–130 ms, search filter ≈ 50–90 ms.
- Images are all `loading=lazy` (194/194). Shared assets: CSS ≈ 36 KB, commerce.js ≈ 41 KB, track.js ≈ 16 KB (uncompressed).

**Decision on R01B-3 (pagination):** not built. At the 200-entry cap the measured CPU and interaction cost is acceptable; re-test on a real low-end phone.

**Changes made (small, measured):** the per-card JSON is no longer parsed at page load (only when a card is opened; the unneeded eager parse of up to 200 cards is gone) and off-screen menu cards use `content-visibility:auto`. Measured effect: search filter on the 194-item menu fell from about 93 ms to about 55 ms; page load time was unchanged (network-bound). No behaviour change; baseline 15/15 and the checkout browser script pass.

**Real risk NOT measured, found by reading the code:** a product picture may be up to **512 KB** and the menu card shows that same file at thumbnail size; there is no resized thumbnail (Workers have no free image-resize). The synthetic fixture uses about 12 KB pictures, so **these figures do not show the cost of real photos**. Worst case for the first screenful (up to about 8–12 lazy cards) is a few MB on mobile data (computed from the cap, not measured). Recommended next step (needs your go-ahead, touches the merchant photo upload): downscale photos in the merchant's browser to about 800 px before upload so most pictures are tens of KB.

**Not measured:** real photos, real devices, Lighthouse, production network and compression, a 100-order merchant Orders list, cold-start latency, database cost under load.
