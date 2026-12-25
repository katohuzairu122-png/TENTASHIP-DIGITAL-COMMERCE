# TCDC-UAT-04 — Batches 3–5 (provisional, local; staging not changed)

Status: IMPLEMENTED — VALIDATION PENDING (hosted CI, physical devices, Owner visual acceptance). No migration after 0044. Production NO-GO.

## Batch 3 — review actions, storefront, preview (04J, 04K, 04L, 04M, 04N)
- 04J: owners see "Submit business/menu for review" directly in the preview bar and menu status bar (existing `/pcom/publication/reviews`); managers are told to ask the owner. Policy unchanged: approval only for first business publication, first complete menu publication, category change.
- 04K/04N: prices are formatted `UGX 150,000` / `USD 12.50` / `KWD 0.005` by `formatMoney` (menu-page-d1.mjs, mirrored in commerce.js). The repeated "No payment taken" statements are removed from the menu page; the single statement remains in the details dialog. Bottom navigation: Basket (non-QR) / Requests / Details.
- 04L/04M: preview draws authenticated product pictures (initials placeholder only when no picture); Desktop shows a 1100px layout scaled to fit, Mobile a 390px frame; both use the real customer renderer in a script-free sandboxed iframe (no side effects).
- Evidence: `scripts/uat04_batch3_run.sh` (Chromium, Firefox, WebKit; 360 and 1280).

## Batch 4 — product actions, photos, gallery (04P, 04Q, 04R, 04S)
- 04P: the three-dot menu is a titled bottom sheet on phones (<768px) and a positioned menu on desktop: Edit product, Manage photos, Update stock (opens the stock list filtered to the product), Mark available/sold out, Add/remove from menu, Duplicate, Preview, Share, Archive/Restore.
- 04Q: several photos per product reuse `details.media[]` and `product_media_objects` (migration 0016) — **no new migration**. Limit `PRODUCT_PHOTO_LIMIT = 5` (server, `catalogue-authoring-d1.mjs`) and `PHOTO_LIMIT = 5` (UI) is the **proposed** value pending Owner approval; the storage ceiling remains 8 references. Photo manager: cover first, make cover, move earlier/later, remove (detaches from the draft; immutable image objects are retained so published versions keep working), per-photo description, gallery multi-select or camera capture, per-file progress, client-side downscale/compress (browserPhoto). Changing a product's single picture replaces only the cover.
- 04R: customer gallery — scroll-snap swipe, thumbnails, counter, arrows on fine pointers, tap-to-zoom dialog, lazy loading, per-photo alt text, "+N" badge on cards. Same-origin `/media/<id>` only.
- 04S: every upload is authorised per business and catalogue revision, base64-bounded (~512 KB), canonically re-encoded to PNG with size/pixel limits, SHA-256 verified on read, alt text mandatory; limit enforced server-side inside the transaction. Removal never deletes stored objects, so no orphaned R2 object can arise from removal and published snapshots are untouched; the R2 replica is a verified copy written lazily on first authorised read. Unreferenced draft-only image reclamation is NOT implemented (retention policy is an Owner decision).
- Preview limitation: the preview iframe is script-free, so the interactive gallery is verified on the published page, not the preview.
- Evidence: `scripts/uat04_batch4_run.sh`.

## Batch 5 — entitlements, domain, links (04I, 04B, 04O)
- 04I: the Plan screen renders only `/pcom/entitlements`, which derives the displayed limit from the same live operator policy the server enforces (`free-gates-d1.mjs`); the 50 listing limit is a live policy value, not a commitment.
- 04O: public link, copy, QR download, WhatsApp share and preview already exist on the Menu tab (UAT-01/02); unchanged.
- 04B: see `docs/TCDC-OFFICIAL-DOMAIN-RUNBOOK.md` (documentation only; no DNS, route or Access change made).

## Owner decisions still open
Five-photo limit; 50-listing limit; official-domain activation; translation review (fr/ar); retention of unreferenced draft images.
