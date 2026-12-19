# STAGING-04A/B — catalogue and transaction acceptance
Date: 2026-12-19. Scope: restricted staging, synthetic-only. Production/public release NO-GO.

## Current live evidence before this PR
Main fa7140164d92fd20a60cd4d2d449012099023b12; live Worker version 8259dae1-84b5-457e-8f7e-63a5e96aa857 at 100%, deployment 363ab4a7-83b7-4936-8ddb-e04fe14d8aa0. Owner screenshots show authenticated navigation and a draft catalogue. The prior signing-key and navigation incident is no longer reproduced in these screenshots.

Read-only D1 aggregate queries: 1 user, 1 business, 2 branches, 1 PCOM profile, 2 catalogues, 4 entries, 1 details record; 0 media objects, publication versions, stock items/records, reservations, inventory events, orders, order allocation receipts, commercial requests, conversions and institutional accounts. 33 migration receipts, zero foreign key violations. No owner records changed. This confirms draft persistence, not transactional completion.

## Remediation
The existing merchant photo form posted to an unimplemented Worker route; existing authoring also explicitly rejected media references. Implement the existing bounded upload contract, allowing PNG/JPEG selection via client conversion to <=1024px PNG; server accepts only bounded non-interlaced 8-bit RGB/RGBA PNG, checks structure/CRC and bounded decompression, rejects invalid filters/raster length, strips ancillary metadata by rebuilding the PNG. On authorized read, use the existing private R2 lazy replica plus D1 integrity/ACL verification. Keep the 512 KiB stored limit, original 8 attachments per entry and 100 immutable images per business. Scope and current revision are rechecked atomically with media, details, audit and catalogue revision. Changes to ordinary details preserve valid same-entry references; no raw external image URL, arbitrary R2 access or cross-tenant attachment.

No new tables or migration changes. Photo decode is not proof of independent security certification; browser conversion and live deployment require actual tests. Existing Python reference server remains separate. Made-to-order allocation remains unsupported in D1, and this PR does not change that capability or add real payments.

## Joint automated journey
Native Worker, local Miniflare D1/R2, isolated persistent directories and all 33 migrations. Public/storefront capabilities start disabled. Verify draft authoring, UGX variant price, authenticated photo upload/stale/invalid/access denial, same-entry media reference, private R2 read and persistence across restart, variant immutability under tracked stock, publication/order gate refusal. Only disposable fixture SQL enables synthetic eligibility (never live staging). Verify stock, reservation replay/conflict, no over-reservation, no recount below active hold, order estimate and replay, competing acceptances and exactly one allocation, guest access isolation, release, fulfilment and final quantities. Existing reservation conversion, compensation, expiry and hosted browser suites remain required.

## Remaining live gates
- Merge only after hosted checks; deploy only the reviewed merged Worker and static asset bundle with the exact existing restricted staging bindings and Access policy.
- Owner tests synthetic draft (photo, variants, refresh and stock); read aggregate data again. No institutional approval bypass or direct live DB writes.
- Publication, reservation conversion/order journeys in live restricted staging require authorized synthetic institutional review after independent custody gate; do not approve INFINICUS LLC or activate public/storefront paths to manufacture evidence.
- Stage 04C/D, managed recovery, independent custody, public/production signature and remaining release gates stay open.
