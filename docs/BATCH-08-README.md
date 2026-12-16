# TCDC v0.8.0 — Intelligent QR Infrastructure

Cumulative local Python/SQLite prototype extending Batch 07. Python 3.11+ and the pinned QR encoder are required. No production resources or existing Tentaship systems were modified.

## Run

```sh
python -m pip install -r requirements.txt
python -m tcdc serve
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch08_smoke.py
```

The last command also needs optional local validation libraries OpenCV, NumPy and CairoSVG; they are not runtime requirements. The default listener is loopback, http://127.0.0.1:8080. Set TCDC_PORT before starting if needed. See docs/BATCH-07-README.md for storefront and merchant editor instructions. Earlier batch README files remain in docs/.

## QR administration API

All administration endpoints require a Bearer session and owner or manager membership of the specified business. Let `B=/api/v1/businesses/{business_id}/qr`.

- GET B: list up to 500 destinations (local provisional limit).
- POST B: create an immutable destination. Request JSON: `{"catalogue_id":"<id>","kind":"business","label":"Entrance"}`. The returned `id` is the opaque QR identifier. Kinds: business, branch, table, room, location, product, collection. Branch/table/room/location require `branch_id`; product/collection require `target_id` referencing a product or collection in the same catalogue. Business QR uses a merchant-selected catalogue; multiple catalogues may have multiple codes. Physical labels are public metadata: never enter guest names, phone numbers or room occupants.
- GET B/{id}: inspect status, label, target and revision.
- PATCH B/{id}: change status using `{"status":"disabled","expected_revision":1}` (active, disabled, retired). Disabled codes may be reactivated. Retirement is permanent. Destination identity and target cannot be reassigned.
- GET B/{id}/svg: authenticated vector QR download, suitable for printing, encoded with the configured loopback origin and `/q/{id}`. Host headers are ignored. Save the SVG and print with its four-module quiet zone intact. It is a local test code, NOT a production/phone-accessible code. No public origin or commercial printing has been approved.
- GET B/{id}/analytics: aggregate successful public GET requests by UTC day, limited to the latest 90 recorded days. HEAD, blocked destinations and failed resolution do not count. Requests are not unique people or confirmed camera scans; bots and refreshes may count. No visitor IDs/IP addresses are stored by this analytics table.
- GET/HEAD /q/{id}: anonymous current published storefront. Product and collection links filter the published projection; physical context links show escaped branch/label text. Draft content is not exposed. Unpublished/disabled/retired/missing target returns 404. The code is not authentication, order authorization, physical presence proof or evidence of purchase.

## Verification

124 automated tests passed (111 inherited and 13 new). 17 loopback HTTP checks and one independent SVG raster/decode check passed; logs in docs/. The decode verified the exact configured origin and opaque path, including an untrusted Host header. Migration 0007_qr.sql adds two tables and an immutable-target trigger. Earlier six migrations unchanged. Existing migration-count assertions updated to seven.

## Limitations and carry-forward

No hosted URL, mobile camera/physical print acceptance, merchant QR graphical workspace, batch label printing, visitor deduplication, scan rate-limiting/async analytics, data retention job, or production capacity testing. Branch/table/room/location metadata does not yet enforce branch-specific catalogue or inventory and must not be treated as verified physical presence. Branch schedules and orders remain separate. No new browser acceptance; Batch 07 Chromium policy blocker remains. QR encoder dependency and local capacity/analytics rules are provisional. SQLite aggregate writes are synchronous and unsuitable for unbounded public traffic; deploy only after abuse controls, privacy retention, hosted origin and load testing have been approved.
