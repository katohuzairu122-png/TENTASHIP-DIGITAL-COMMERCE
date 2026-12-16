# TCDC-PC-03 — Catalogue, inventory and customer experience completion

INFINICUS LLC | v0.23.0 | Local synthetic-data rehearsal | Production NO-GO

## Implementation

- PC-03A: optional optimistic revision checks on catalogue, category/collection and entry PATCH; merchant UI uses the revision for renaming catalogue/group/entry and changing entry category. Legacy callers can still omit revision; DELETE does not have a revision contract. Existing advanced product details still use JSON editor.
- PC-03B: additive migration `0016_product_media.sql`, immutable catalogue/entry-scoped raster bytes in SQLite. Authenticated owners/managers upload PNG/JPEG only, 512 KiB input/output, <=4 million source pixels, one frame, canonical RGB PNG <=1024 pixels per side, mandatory alt text. Re-encoding strips metadata. Max 100 retained objects per business, eight media references per entry. Upload attaches atomically to draft and increments catalogue revision; local image references cannot be assigned to a different entry/tenant. Private read requires business authorization; guest read requires exact image reference in current published snapshot. Removing from draft does not remove from current publication until republished; withdrawal removes public access. Same-origin lazy image rendering on storefront and commerce pages; external media references remain data only, not fetched or embedded. `/merchant/images` local separate-sign-in upload page (manual record IDs). No arbitrary SVG/video uploads, no remote requests. Image bytes included in database-only snapshots.
- PC-03C: bounded owner/manager branch expiry reconciliation via POST `/api/v1/businesses/{business}/branches/{branch}/inventory/sweep` with optional `limit` integer 1–100. Atomic update with existing inventory events and stock revisions; no change to physical stock. Repeated invocation is safe. Merchant inventory action exposes manual sweep. Expired holds already cease to count toward availability based on time; sweep persists their state. Existing commercial request shows expired hold independently; request-level workflow is not automatically cancelled. No scheduled worker activation.
- PC-03D: same-origin raster display and exact integer guest basket price formatting. Existing anonymous checkout/estimate, idempotent order requests and tracking preserved. No customer accounts, payment, fulfilment or order cancellation expansion.
- PC-03E: automated WSGI and loopback HTTP validation of published images through store, product QR and QR commerce pages. Prior QR code validation remains regression evidence; physical scanning and real-browser acceptance not certified.

## APIs

- `POST /api/v1/businesses/{business}/catalogues/{catalogue}/entries/{entry}/images`: bearer session; JSON `{expected_revision,alt,base64}`; returns `id,url,width,height,revision`. Maximum JSON body 710000 bytes. No credential in URL.
- `GET|HEAD /api/v1/businesses/{business}/images/{id}`: bearer session, owner/manager, image/png; includes no-store and nosniff.
- `GET|HEAD /media/{id}`: public only when attached to exact entry in active publication; otherwise 404. Public image URLs are not private once published; copies previously downloaded cannot be revoked.
- `POST /api/v1/businesses/{business}/branches/{branch}/inventory/sweep`: bearer session; `{limit:100}` or `{}`; returns expired, more, stock_records_updated.

## Release gates and limitations

Pillow 12.3.0 is the locally available pinned decoder, not a completed dependency vulnerability review. Local canonicalization and limits do not replace isolated scanning, malware moderation, production upload rate limiting, protected object storage, object lifecycle/retention policies or independent adversarial testing. Immutable storage retains withdrawn/deleted entry images; no hard deletion/GC, quota reset or production privacy policy. 100-image quota is provisional, not a licence tier. Images are stored in the local SQLite database deliberately; target production object storage remains unapproved. Browser and accessibility acceptance pending; legacy external media references do not render. Legacy revisionless edits remain accepted. No scheduled expiry reconciliation, reservation conversion, or order compensation. RB-03/RB-04/RB-05 remain open. RB-01 and all other previously identified release gates unchanged. No deployment, provider connection, real customer data or paid services. No existing Tentaship product modified.

## Validation evidence

Final combined regression suite: 289/289 (281 inherited, 8 new). Real loopback HTTP checks: 17/17. All JS syntax checks passed. All 15 inherited migration files match byte-for-byte. Image backup and restored bytes verified in isolated database; restored merchant sessions invalidated. No real-browser test performed in this batch. Logs: `pc03-final-tests.txt`, `pc03-http.txt`, `pc03-js.txt`, `pc03-migrations.txt`.
