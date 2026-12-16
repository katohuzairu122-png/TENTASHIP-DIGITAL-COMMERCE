# TCDC Batch 04 — Universal Catalogue Engine v0.4.0

Cumulative independent local prototype, Python 3.11+ / SQLite / WSGI (provisional, not production-approved). Extends Batch 03. Prior identity endpoints documented in `docs/BATCH-03-README.md`. All prior infrastructure, identity verification and commercial decisions remain open.

## Run locally

```sh
python -m unittest discover -s tests -v
python -m tcdc migrate
python -m tcdc serve
```

Local default `http://127.0.0.1:8080`. Use synthetic accounts only. Back up previous local DB while stopped, then migrate using the same environment and data root; migration 0003 is additive. Restore backup for rollback; no reverse migration. Production/external binding remains blocked.

## Catalogue API

All paths relative to `/api/v1`. Private requests require owner/manager bearer session and JSON for POST/PATCH; staff denied. `B` = business ID, `C` = catalogue ID, `G` = group ID, `E` = entry ID. No mandatory guest registration.

| Method | Endpoint | Input |
|---|---|---|
| GET | /catalogue-profiles | public profiles |
| GET/POST | /businesses/B/catalogues | POST name, industry (optional general) |
| GET/PATCH | /businesses/B/catalogues/C | PATCH name/industry |
| POST | /businesses/B/catalogues/C/groups | kind category/collection, name |
| PATCH/DELETE | /businesses/B/catalogues/C/groups/G | PATCH name |
| POST | /businesses/B/catalogues/C/entries | name, kind product/service, optional category_id |
| PATCH/DELETE | /businesses/B/catalogues/C/entries/E | PATCH name, kind, category_id (null clears) |
| POST | /businesses/B/catalogues/C/collection-entries | collection_id, entry_id |
| POST | /businesses/B/catalogues/C/unlink | collection_id, entry_id |
| POST | /businesses/B/catalogues/C/publish | expected_revision from current detail |
| POST | /businesses/B/catalogues/C/unpublish | {} |
| POST | /businesses/B/catalogues/C/archive | {} |
| GET | /businesses/B/catalogues/C/versions | version metadata |
| GET | /public/catalogues/C | public active snapshot only |

Create a business using Batch 03 API, create a catalogue, create a category, then add at least one entry. GET detail to obtain current revision, POST publish with that revision; open public JSON URL without bearer token. Draft edits remain private until republished; empty or stale publication is rejected. Unpublish disables the public destination; archive is terminal. Identifiers are opaque; no QR generator yet. Collection membership is many-to-many, and a category must be empty before removal. Removing entries/collections removes draft links, not historical snapshots. All industry modes except display remain disabled.

## Limits and future work

Local safety limits (not subscription entitlements): 100 catalogues/business, 100 groups/catalogue, 200 entries/catalogue, 1,000 links/catalogue, 100 publications/catalogue. Flat groups only; no sorting controls, pagination, branch-specific publication, media, pricing, full product identity, visual editor, public HTML catalogue, QR management, advanced public rate limiting, version restore, or hosted security certification. Snapshot retention policy pending owner review; DB triggers block snapshot update/delete in this prototype, including maintenance until an authorised retention design is implemented. No production deployment or paid services. See completion report and test evidence.
