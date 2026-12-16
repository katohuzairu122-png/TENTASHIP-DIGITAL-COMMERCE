# TCDC v0.7.0 — Digital Storefront Design Engine

Cumulative local Python/SQLite prototype extending v0.6.0. No paid or production resources. Requires Python 3.11+ (standard library runtime).

## Run

From the extracted TCDC-07 directory:

```sh
python -m tcdc
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch07_smoke.py
```

The local application defaults to `http://127.0.0.1:8080`. Register a local synthetic user and create a business, catalogue and product via the inherited API (see docs/BATCH-06-README.md and docs/BATCH-04-README.md). Open `/merchant/design`, sign in, select a catalogue, load the design, choose template and palette, edit brand name/tagline and visibility preferences, save draft and publish. The public destination is `/store/{catalogue_id}`. Guest browsing needs no account. The existing public JSON API remains available. No ordering/payments or QR generation in this release.

## New functionality

- Three templates: grid, menu, editorial; five curated contrast-oriented palettes.
- Merchant design API GET/PUT `/api/v1/businesses/{b}/catalogues/{k}/storefront`, owner/manager only. PUT body `{"expected_revision":N,"design":{"template":"menu","palette":"plum","brand_name":"My shop","tagline":"Browse","show_prices":true,"show_descriptions":true}}`.
- Private draft editing and immutable publication integration; old snapshots keep default rendering. Existing catalogue publishing endpoint publishes the whole saved draft.
- Responsive server-rendered public HTML with category links, collection sections, product/service cards, prices, variant options, specifications and keyboard skip link; merchant editor uses local JS and in-memory authentication.
- Migration 0006_storefront.sql; earlier five migrations byte-identical.

## Boundaries

Price/description switches change presentation only; published JSON still contains these values. Media references are deliberately not loaded; secure asset pipeline remains unimplemented. No arbitrary CSS/HTML, remote tracking or browser-persisted session token. Editor preview approximates the public layout and does not render all metadata. Full drag/drop, logos/media, custom fonts, localization, advanced template tools and accessibility/performance certification remain open.

## Verification

111 automated tests passed (100 inherited + 11 new). Real loopback HTTP checks in docs/batch07-http.txt. Browser acceptance script scripts/batch07_browser.py requires Playwright and Chromium; attempted, but Chromium reported ERR_BLOCKED_BY_ADMINISTRATOR for the local URL. See docs/batch07-browser.txt; no successful browser test or responsive/keyboard acceptance claim. JS syntax check passed. Previous migration-count expectations updated to six; no prior test behavior removed. No deployment, paid activation or changes to Tentaship Loyalty/Studio.
