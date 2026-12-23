# TCDC-UAT-01 — Beginner-first catalogue and product experience (provisional)

Frontend-only usability correction after Owner staging acceptance. No migration, no Worker/API change, no deployment, no staging action.
Files: `tcdc/static/pcom-identity.js`, `merchant.css`, `i18n-messages.js` (no new static asset; the 25-file asset set is unchanged).

## What changed
- Catalogue tab is now **My products**: picture thumbnail, name, price (business currency, thousands separators or "Request price"), status
  (Available / Sold out · On menu / Not on menu yet), search, All/Available/Sold-out chips, footer count, one **Add product** button.
- **One** add/edit form replaces the picture form, the "Add product or service" form, the per-item "Edit details" forms and the separate photo form:
  picture, name, optional price, optional short description, Available toggle, **Save & publish** / **Save as draft**. One consolidated save.
- **More options** (collapsed): currency, opening quantity (tracked stock, new products only), SKU, availability wording, made-to-order production,
  variations, type (mixed businesses). Existing variants round-trip, including options beyond the second pair.
- Currency is inherited (first priced product → last used → country default → USD). The catalogue is auto-created ("My products") on the first save.
  Catalogue picker only appears when there are several. "Create catalogue", storefront address, discovery, delivery fee/zones, request modes, QR
  and rename now live in the collapsed **Publishing and storefront settings**. Draft revision numbers are not shown.
- Quick actions (⋮): Edit product, Change picture, Mark as sold out / available, Add to menu, Duplicate product, Share product.
- Browser-side image preparation: originals up to 25 MB / 120 MP are scaled to ≤1024 px and re-encoded as PNG ≤480 KiB in 0.85× steps. The server still
  validates, decodes and canonically re-encodes every upload (limits unchanged).

## Not implemented (backend gaps — need Owner decision)
1. **Delete product**: the Worker has no catalogue-entry delete route (Python backend has one). Product pictures are immutable records
   (`product_media_no_delete`), so a real delete needs a backend design (soft-archive flag vs. hard delete incl. media/inventory/orders references) and likely a migration.
2. **Remove a single product from the menu**: publication is atomic for the whole catalogue; no per-product visibility exists. "Withdraw menu" stays in the Menu tab.
3. Made-to-order production is rejected by the Worker (`unsupported_product_details`); the control is shown and the server error is surfaced.

## Behaviours to know
- **"Sold out" is the advisory availability note, not live stock** (unchanged semantics). Live stock stays under More › Stock and availability.
- **Publishing a live menu**: the Worker's publish route accepts only a *draft* catalogue. Updating an already-live menu therefore withdraws and
  republishes it back-to-back; a failure between the two steps is reported explicitly ("menu was withdrawn … press Publish menu"). A short gap is
  possible. Proposed backend fix (Owner decision): in-place republish.
- Duplicate copies details but not pictures or SKU. Share uses the item link (bound storefront), else the menu link.
- fr/ar strings for new text are unreviewed.

## Evidence (local synthetic only)
- Before: catalogue page 5672 px (320) / 5384 px (390) tall with one item expanded; 4+ separate forms. After: 1373 / 1267 px with 4 products; one form; no horizontal overflow at 320 and 390.
- Automated path timing (`scripts/uat01_timed_entry.py`, Chromium, local Worker): Catalogue → Add product → picture, name, price → Save & publish =
  4 taps, 3 fields, advanced settings never opened, ~1.4 s. This is a **scripted path measurement, not a human usability test**; the 30-second
  beginner target needs Owner-run observation on a real device.
- Updated (same journeys, no assertion weakened except the removed revision/512 KiB-reject expectations, replaced by resize acceptance and decode/25 MB rejection): `scripts/r02_acceptance.py`, `scripts/pcom_b03_final_browser.py`, `scripts/pcom_b03_final_js_test.cjs`.
- Pre-existing, unrelated: `scripts/pcom_b03_browser.py` already failed before this change (waits for "Add another commercial profile") and is not in CI.
- Production NO-GO. Owner visual acceptance, real-device and WCAG review remain required.
