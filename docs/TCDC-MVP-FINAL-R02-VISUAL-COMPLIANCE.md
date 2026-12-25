# TCDC-MVP-FINAL — R02 Visual Compliance Matrix (provisional, local; nothing deployed)

Reference: `Tentaship_Commerce_UI_Visual_Reference_R02` (13 mobile mock-ups, "design proposal / sample data / static mockup").
Implementation: shared dark-navy visual system (`--r-*` tokens in `storefront.css`, overrides in `merchant.css`), icon-tile row / count-tile / bottom-navigation components (`.r02-*`), applied to every interface in the 13 pages. No migration, no new asset, no new route family except what was already delivered by the functional block.
Evidence: real Chromium on loopback synthetic worlds at 390 px and 1280 px. Capture scripts: `scripts/r02_visual_capture.py` (pages 1–5, 8, 10–13), `scripts/customer03_acceptance.py` (pages 5–7), `scripts/r02_visual_capture.py` (page 9, real pending review). Screenshots are in the evidence package (`r02-visual-evidence.zip`), named as below. Not a hosted, physical-device or WCAG certification.

Legend: **M** matches, **A** adapted (same structure, copy/labels differ because the real data/engine differs), **D** deviation (listed in the last section).

| # | Reference page | Route / component | Backend | Screenshot evidence | Status |
|---|---|---|---|---|---|
| 01 | Registration & onboarding | `/merchant/personal` → Create an account; `#choice-activity` cards | `POST /api/v1/pcom/register` | `p01-register-{mobile,desktop}`, `p01b-business-type-{mobile,desktop}` | A — 4-step wizard (the reference shows one screen); Products/Services cards plus two more types; "Free to get started" note present |
| 02 | Merchant dashboard | `/merchant/personal` → Home (`renderTab` home) | `/overview`, `/pcom/storefront`, `/pcom/alerts/unread` | `p02-dashboard-{mobile,desktop}` | A — count tiles, primary Add product, View storefront / Messages / Business settings rows, six-item bottom bar on phones (reference shows four; Menu and Messages kept because their handlers and tests exist) |
| 03 | Product creation & photos | Products → Add product (`form.product-editor`) | catalogue/entry/media routes | `p03-add-product-{mobile,desktop}` | A — picture-first form, price, availability, collapsed More options; multi-photo gallery is in the form (limit 5, proposed) |
| 04 | Customer storefront | `/store/{catalogue}`, `/discover` | published snapshot, `/public/commerce/store/*` | `p04-storefront-*`, `p04b-discover-*` | A — product grid with price, stock badge, View item; Contact/Directions/WhatsApp row; bottom bar Menu/Basket/Requests/Details |
| 05 | Basket & checkout | storefront Basket tab → checkout dialog | `conversion/checkout`, `checkout-options` | `p05-basket-*`, `c3-*-2-order-confirmation` | A — collection/delivery choice, delivery address consent, server-validated totals; cash only, no online payment |
| 06 | Order tracking | `/track-order` | `/public/orders/{id}` (hashed key, fragment hand-off) | `c3-*-2-order-confirmation`, `c3-*-3-order-confirmed` | M/A — status banner, step rows with ticks, Contact business |
| 07 | Digital receipt | `/track-order` → View receipt card | `/public/orders/{id}/receipt` | `c3-*-3b-receipt` | A — structured receipt card; payment always "not verified by Tentaship" |
| 08 | Administrator dashboard | `/platform` → Platform overview | `/platform/trust-overview`, `trust-businesses` (named MFA) | `p08-admin-dashboard-*` | A — live counts (not the sample 124/12/108/4) |
| 09 | Publication approval | `/platform` Review centre | `/platform/reviews*` | `p09-publication-approval-{mobile,desktop}` | A — existing review centre restyled; approve / return for correction / reject with reason |
| 10 | Customer protection (Help & Safety) | `/help` | `/public/reports`, `/public/disputes` | `p10-help-*`, `help/*` | M/A — five action rows, case card, draft-policy banner |
| 11 | Platform announcements | `/platform` → Announcements form | `/platform/announcements` | `p11-announcement-*` | A — audience select (not radio rows) with Preview announcement |
| 12 | Operational health | `/platform` → Runtime health | measured: D1 round-trip, schema, ledger, quarantine, pause state | `p12-health-*` | M/A — rows with tick/`?` from actual probes; R2 shown as "not measured" |
| 13 | End-to-end workflow | `/platform` → Commerce lifecycle | static process list | `p13-lifecycle-*` | A — seven rows; informational, not live data |

## Verified workflow (registration → transaction), local synthetic
Register (wizard) → business type → private draft → add product with photo → preview → administrator review (named MFA) → publish → customer opens `/store/…` anonymously → quote request → merchant offer → guest accept → conversion checkout (collection) → merchant confirms → customer tracks, views receipt and payment summary. Evidence: `final_acceptance.py` (55 checks), `uat02_acceptance.py`, `customer03_acceptance.py` (52 checks).

## Outstanding deviations (honest list)
1. Reference pages are narrow phone mock-ups; the desktop layout is the same components in a wider container, not a separately designed desktop.
2. Icons are the existing glyph/SVG set and CSS marks, not the reference's custom icon tiles.
3. Page 03 shows three product photos with Cover/Add actions; the real editor has one photo area plus a gallery list (limit 5 is proposed).
4. Page 05 shows a stepper (+/−) basket; the real checkout dialog is quotation-first for items without a fixed price.
5. Page 09's reference lists five review sections; the real review centre shows one review with its snapshot.
6. Page 11 audience is a select, not radio rows.
7. Merchant bottom bar has six items (reference four).
8. French and Arabic strings for the new labels are unreviewed; RTL is not visually re-verified in the dark theme.
9. Firefox/WebKit, physical devices, hosted CI re-run, WCAG contrast certification not performed for the new theme. Contrast of muted text on card surfaces was not measured numerically.
10. Customer storefront accent templates other than the default (navy, plum, charcoal, terracotta) keep their own header colours on the dark body.
Production remains NO-GO.
