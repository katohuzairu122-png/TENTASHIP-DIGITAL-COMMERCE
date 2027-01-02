# BUSINESS-LINK-R01 completion register (provisional, 2027-01-02)

The repository holds no "BL-01 to BL-07" specification text. The approved source is `Tentaship_Business_Link_Visual_Implementation_Roadmap.pdf` (blocks A–N). Mapping assumed here: BL-01 identity/link (B,C), BL-02 appearance (D), BL-03 QR and print (E,F), BL-04 express ordering (G), BL-05 industry action (H), BL-06 gallery/updates/followers (I,J), BL-07 analytics and release (K–N). Please confirm or correct this mapping.

| Item | State | Note |
|---|---|---|
| `/b/{alias}` short link (stable business identity) | BUILT, merged (PR #170) | equivalent to `/s/`; unapproved/withdrawn menus 404 |
| Order now button | BUILT, merged | shown only when ordering is open |
| Sharing, copy link, business QR (PNG/SVG/print sheet) | BUILT earlier | existing merchant share card |
| About (description, hours, contact) | PARTIAL | description on the header, hours/contact in Details; no separate tab |
| Product and service listings, ordering integration | BUILT | existing menu, basket, quotation, booking engines |
| Product-specific and table QR | BUILT (PR #172): merchant create/download/print/turn off; `GET /qr/{q}/svg`; tests `context-qr.test.mjs` and the extended QR browser test | `/q/` pages show the menu only; ordering from a table code is not enabled (Owner decision) |
| Printable QR materials (poster/card/table tent) | NOT BUILT beyond the single print sheet | client-side, no migration |
| Logo and cover images | BLOCKED: needs a migration | existing image objects are entry-scoped (0016) |
| Gallery and Updates tabs | BLOCKED: needs a migration and moderation/consent design | |
| Followers with consent | BLOCKED: needs a migration and consent/unsubscribe design | must not force accounts or become a loyalty scheme |
| Merchant-controlled visibility of each section | BLOCKED until the sections above exist | |

## Proposed migration 0052 (NOT applied, NOT approved)
`business_branding` (logo_image_id, cover_image_id, revision), `business_updates` (draft/published/archived, bounded text, optional image, review link), `business_gallery_items`, `business_followers` (consent channel, verified destination hash, unsubscribe token hash, append-only events). Requires: Owner approval, a coordinated staging re-pin, staging first, moderation rules, privacy/retention decision, image-storage reuse review. Production pipeline stays at 0049.

## Owner decisions needed
1. Approve 0052 scope above (or reduce it).
2. Confirm the BL-01..07 mapping.
3. Follower consent model and retention; moderation of updates/gallery.
