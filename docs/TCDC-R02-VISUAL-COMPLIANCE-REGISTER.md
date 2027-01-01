# TCDC-CUSTOMER-ORDER-R02 — visual compliance register (provisional)

Sources read in full (all 10 pages of each, text and every mobile/desktop illustration):
- `Tentaship_Commerce_R02_Visual_Implementation_Roadmap_2.pdf` (R02)
- `Tentaship_Business_Link_Visual_Implementation_Roadmap.pdf` (BL)

Status key: **I** implemented · **P** partial · **M** missing (not started) · **D** deliberate deviation (reason given) · **O** needs an Owner decision.
Evidence is local and synthetic: Chromium captures from `scripts/customer_order_screens.py` (80 shots: 320/375/768/1920, light/dark, en/fr/ar). Nothing here is real-device, WCAG or hosted-staging acceptance. The PDFs state that all screens are proposed, not live; "side by side" below means the implemented capture compared with the illustrated layout and labels.

## A. R02 PDF

| PDF page | Requirement | Status | Notes / evidence |
|---|---|---|---|
| 1 | Extend, do not replace, the ordering engine; blocks A–K, R01 | I | No new engine, table family or auth. Migration 0051 is additive. |
| 1 | Palette navy `#081C29`, cards `#102E3D`, mint `#24DCA7`, gold `#E5C46B`; accessible light equivalents | P | Implemented palette is `#0f2532` / `#16384a` / `#3ad7b6` (existing tokens, AA-checked in the a11y script). No light theme on customer pages. **O**: adopt the exact PDF hexes globally? |
| 2 | Discover list, menu cards, "Add to basket", bottom nav Discover / Basket / My orders | P | Menu cards, price, stock badge and Add exist. **D**: the existing shared shell is Home / Explore / Orders / Requests / Account (RFINAL rule: one shell); the menu bottom bar is Menu / Basket / Requests / Details. Three-tab nav not applied to avoid a second shell. **O** |
| 2 | R02B thumbnails, WebP/JPEG/PNG, validation, lazy load | I | `image-formats.mjs` + 480 px thumbs; structural validation (not pixel decoding). Real-photo bytes/quality measurement on real devices: M. |
| 3 | Basket: picture-first rows, quantity edit/remove, total, Checkout | I | Compact rows, −/+ (44 px), remove icon, subtotal, "Continue to checkout". Captures `basket-*`. |
| 3 | Checkout: 1 Fulfilment, 2 Payment, 3 Review, "Keep in My orders", Place order | I/D | Numbered sections added. **D**: section 1 reads "Collection or delivery" because the Owner-authored R01D test bans the word "fulfilment" on the customer checkout. Place order and default-ticked My-orders box present. |
| 3 | Separate routes, back navigation, revalidate on submit, 64-hex keys | I | Basket and checkout are separate pages; engine revalidates; request keys unchanged. Refresh/retry/price-change/sold-out/duplicate covered by existing engine tests. |
| 4 | Quote request → quote received → accept and checkout; booking with available time, review, confirm | P | Engines exist (R03 quote checkout, booking, confirmed allocation). Screens were not restyled in this PR; captures not taken. **M**: side-by-side for these two flows. |
| 5 | Fulfilment (collection / delivery / offline payment), Continue | P | Choices exist inside checkout; not a separate "Fulfilment" screen (same engine, one page). |
| 5 | My orders: order cards (ref, business, total), status, View order, Remove from device ("does not cancel") | I | Cards with business, reference, status chip, "Status updated", Remove. The card does not show the total (list read does not carry it): **P**. |
| 5 | Default-on storage, notice, opt-out, removal, keys out of URLs | I | 30-day expiry, persistent opt-out; keys only in local storage / headers. |
| 6 | Merchant orders: Needs attention, reference, elapsed time, total, next action, Accept/Decline | I/P | "Needs attention (n)" group added (submitted orders first). Wait time, total, plain actions exist. Decline "Provide reason" field: **M** (existing transition has no reason input). |
| 6 | Atomic per-business cap; abuse mitigation; defaults need review | I / **O** | Trigger-enforced cap (default 100), buckets 240/3000. **Proposed values only, not approved.** No merchant UI to change the cap: **M**. |
| 7 | Notification preferences: in-app, email, SMS, push; verify first; "Save preferences" | P | Channel panel on the order page, consent + verified code (email/SMS), push permission flow. **D**: per-order panel rather than one "Save preferences" page; merchant reminder / delivery-status message types are not separate preferences. Adapters disabled. |
| 8 | Desktop: separate page regions; not a mandatory 3-column checkout | I | Basket/checkout are centred 600 px columns on desktop (`basket-en-dark-1920.png`). |
| 9 | One outbox → dispatcher → adapters; consent, dedupe, retry, receipts; no tracking key in bodies | I | `notifications-d1.mjs`, append-only receipts, 5 attempts with backoff; tests. No scheduler: `dispatchDue` runs after merchant order writes only. **M**: scheduled retries / 30-minute merchant reminder message delivery (in-app reminder only). |
| 10 | Captures at 320/375/768/1920, light/dark, fr/ar RTL; contrast, keyboard, 200 % text, safe areas | P | Captures done (no overflow, direction correct). Keyboard, focus, 200 % zoom, reduced-motion checks pass in the local script. Screen reader, real-device safe areas and formal contrast audit: **M**. |
| 10 | Protected staging + owner real-device review | M | Pipeline re-pinned (prepared, not run). |

## B. Business Link PDF

| PDF page | Requirement | Status | Notes |
|---|---|---|---|
| 1 | A–N roadmap | P | Only parts of B, C, D, E, G exist; F, H (partly), I, J, K (partly), L, M, N below. |
| 2 | One business record, stable opaque public id, friendly slug as alias, old QR survives renames | P | `/shop/{business}` (stable) and `/s/{alias}` with irreversible alias reservations (migration 0024) exist. PDF shows `tentaship.uk/b/infinite`: route prefix `/b/` not present. **O**: adopt `/b/` or keep `/s/`. |
| 2 | Storefront header: name, "Coffee / Bakery / Kuwait" line, Order now, tabs Shop / About / Gallery / Updates | P | Header is now name + tagline + Share + Details (contact, WhatsApp, directions inside Details). **M**: category/region line (no stored field), About/Gallery/Updates tabs, "Order now" primary button. |
| 2 | Private draft at registration; public needs approval | I | Existing default-private + publication approval. |
| 3 | Appearance editor: logo, cover, description, brand colours, hours, preview, save draft | P | Description, fixed accent palette, hours, preview exist (0050, R03). **M**: logo and cover images. |
| 4 | QR and links: business / menu / product / table QR; print pack PNG+SVG+PDF; posters | P | Stable QR, copy link, PNG/SVG download exist. **M**: per-product QR, table QR, PDF print pack, poster/card layouts. |
| 5 | Express ordering: deep link preselects product and quantity, never submits on scan | M | Item deep link to menu item exists; preselected basket quantities do not. |
| 6 | Industry actions: order / book / request quotation chosen by capability | P | Engines and capability gates exist; the customer storefront does not yet pick one primary action per business type. |
| 7 | Gallery, updates, followers with consent | M | Not started (needs design, migration, moderation, consent). Per-product photo galleries exist. |
| 8 | Sharing and analytics: visits, QR visits, orders submitted | P | B14 analytics and QR request counters exist (owner/manager). Visits/referrals/conversion definitions: **O**. |
| 9 | Presentation layer over existing engines | I | No parallel commerce system was created. |
| 10 | 320/390/768/1440/1920, QR resolution, unpublished pages, merchant editing tests | P | 320/375/768/1920 captured; 390 and 1440 not. |

## C. UWS-05 five-step standard
The repository and both PDFs contain **no definition of UWS-05**. Interpreting the five names given in the request, the customer order journey maps as:

| Step | Implementation |
|---|---|
| START | Menu or basket entry; basket held in this tab |
| INPUT | 1. Collection or delivery, name and phone |
| REVIEW | 3. Review: total and agreement checkbox before anything is sent |
| EXECUTE | Explicit "Place order"; nothing is sent on scan or load |
| FINISH AND RETURN | Confirmation with private key, "See my order", and (new) "Back to menu" |

Other operational features (merchant order handling, quotation accept, booking, stock, publication) were **not** re-engineered to this standard in this PR; they keep their existing review/confirm steps. **O**: supply the UWS-05 text so each feature can be audited against it.

## D. Owner decisions outstanding
1. Exact palette hexes and light theme for customer pages.
2. Three-tab customer navigation versus the shared five-tab shell.
3. `/b/` versus `/s/` public route; storefront tabs, category/region line, logo and cover.
4. Business Link blocks F, G, I, J and K scope, schema and consent model.
5. Defaults: open-order cap, abuse buckets, 30-day retention (still proposed).
6. SMS provider and cost; push and email enablement; scheduler for retries and reminders.
7. fr/ar native review; real-device and WCAG acceptance; UWS-05 definition.
