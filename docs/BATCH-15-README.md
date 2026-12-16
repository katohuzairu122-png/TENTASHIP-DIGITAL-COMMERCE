# TCDC v0.15.0 — Industry Configuration Packages

Cumulative local Python/SQLite prototype extending v0.14.0. Install `pip install -r requirements.txt`, run `python -m tcdc serve`, open `http://127.0.0.1:8080/merchant` on a host allowing loopback browser access, and use a synthetic merchant account. Select a business, then Industry packages. Preview a starter package, enter a new catalogue name, and create a private draft. Add genuine items, pricing and specifications through existing tools; review before publishing. Commercial modes require separate merchant opt-in and existing checks.

## Packages
| Block | Packages |
|---|---|
| 15A | Restaurant, café/bakery, hotel/hospitality |
| 15B | Fashion, jewellery |
| 15C | Supermarket, electronics, general retail |
| 15D | Furniture, construction supplies, wholesale |
| 15E | Professional services, salon/appointment businesses |

13 version-1 presets map to eight inherited catalogue profiles and three existing storefront templates. Each specifies editable category seeds, a template, suggested attribute labels and potential workflows. Attributes and workflows are guidance, not required schemas or granted permissions. No sample products, stock, prices, bookings, orders, QR destinations or financial settings are created. Industry-specific defaults are provisional and may be inappropriate for a particular merchant. No regulated item or legal-compliance certification is implied.

Public read-only `GET /api/v1/industry-packages` lists the static registry. Authorized owner/manager `POST /api/v1/businesses/{id}/industry-packages` accepts exactly `package_id`, `package_version`, `name`. Stale versions and unknown fields are rejected. New catalogue, categories, design and audit events are written atomically; no existing catalogue is changed. Tenant capacity enforced. Seeded draft is revision 1; existing revision-checked editing and publishing continue unchanged. Package provenance recorded in existing identity audit, not added to public snapshots. No automatic publishing; empty catalogues remain unpublishable. Repeated valid creation calls can create distinct drafts; no creation idempotency contract added. All ten migration files unchanged; no new dependency.

## Evidence
Run `python -m unittest discover -s tests -v` and `PYTHONPATH=. python scripts/batch15_smoke.py`. 211 automated tests passed (202 inherited + 9 new), including creation for every package, atomic rollback, capacity, permissions, existing publication preservation and normal publish flow. 15/15 real HTTP checks passed; JS syntax passed. See `docs/batch15-*.txt` and `docs/BATCH-15-COMPLETION.md`.

## Limitations and next
All five blocks have locally verified starter configuration coverage, but remain partial against full vertical operating workflows. Industry-specialised enforcement, legal checks, rich forms, POS, advanced hospitality resource management, accessibility/browser interaction, production load and commercial certification are pending. No new browser run in this batch; earlier local navigation restriction remains unresolved. All earlier outstanding decisions remain open. No paid service activation, production deployment or modification to other Tentaship products. Next: Batch 16 — Commercial Licensing and Monetization.
