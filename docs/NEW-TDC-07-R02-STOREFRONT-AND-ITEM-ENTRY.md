# NEW-TDC-07-R02 — Simple item entry, customer menu and commerce interaction (provisional local baseline)

No migration, no deployment, no remote action. Synthetic data only. Production NO-GO.

## What changed
- **Merchant**: nav = Home · Catalogue · Menu · Orders · (Appointments/Attendance for service profiles) · Messages · More (Stock, Alerts, Growth, locations, advanced console). Catalogue opens on *Add an item*: Camera/Gallery picture first (client-side canvas thumbnail), name, short description, optional price + currency, availability, optional quantity; "Save & add to menu", "Save & add another", "Save to catalogue". Staged save (entry → details → picture → inventory → publish) with explicit partial-failure messages. Publishing/ordering/request-mode settings are collapsed under "Publishing and storefront settings". Entry list: search, 25-item paging, collapsed cards, per-item "Edit details" (scales to hundreds of items).
- **Menu tab**: status, preview, shareable link (copy/share/QR), publish/update/withdraw, an off-by-default "Customer requests" switch with a warning.
- **Customer menu** (`/shop|store|q/<id>`, server-rendered, mobile-first, no inline script, all text escaped): business header, Share / Contact / Business details, search, category chips, 2-column grid with picture, name, description, price or "Request price", availability badge (In stock / Out of stock / Available to order / Ask availability), item dialog with quantity stepper and total. Actions per item: Request order, Ask availability, Request more information, Make a price offer / Request offer — all through the existing public quote-request endpoints. "My requests" shows status, merchant offer, Accept/Decline/counter-offer, and "Confirm order request" only where a conversion preflight succeeds. Tracking secrets stay in `sessionStorage`, never in URLs. No payment.
- **Error handling (F)**: status line cleared on every action; each section shows loading, empty, error ("could not load" + Try again) and `not_found`-specific text instead of a stale banner; Menu and Alerts have real content/empty states.

## Root cause of the reported `not_found`
Probes with an authorized owner session against the current Worker return 200 for every endpoint the Orders/Quotations/Menu/Alerts tabs call. The persistent message was a **stale status banner** (never cleared by later successful navigation), plus Menu having been mapped to the growth/entitlements view. Both are fixed. The deployed staging revision could not be audited (no staging access authorized); re-verify after an Owner-authorized deployment.

## Verified locally (synthetic)
`scripts/r02/run.sh` (fresh Miniflare Worker world per browser, mobile 390×844): 16/16 checks on chromium, firefox and webkit — picture-first entry → menu publication → customer discovery with picture → price offer → merchant offer → customer counter-offer → merchant re-offer → accept → confirm → order visible to both parties; no page errors. `menu-storefront.test.mjs`: picture publication/tenancy/escaping/no stock numbers/withdrawal; negotiation lifecycle; bound storefront fails closed. Screenshots are attached to the session, not committed.

## Known gaps (not closed)
1. No free-text merchant↔customer thread without a price; an offer's *terms* field is the reply channel. A real thread needs a migration and design.
2. Quantities are never shown publicly (invariant); badges only. No "Open" badge or cover image (no hours model; no approved safe cover delivery).
3. No customer account/"Account" tab; replaced by a Details dialog.
4. Negotiated quote → order conversion **fails closed** for catalogues bound to a personal storefront alias (existing consent-control policy). Customers see "Offer accepted. The business will confirm the next step." A Worker-native personal-checkout quote design is required.
5. Customer menu text is English only; fr/ar merchant strings are unreviewed.
6. Quote requests support single-variant, non-made-to-order items only.
7. Real-device, WCAG, hosted and staging acceptance pending; the staging revision itself is unaudited.
