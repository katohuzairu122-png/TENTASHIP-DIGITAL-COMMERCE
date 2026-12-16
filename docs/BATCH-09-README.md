# TCDC v0.9.0 — Customer Commerce Interface

Cumulative Python/SQLite local prototype extending Batch 08. Requires Python 3.11+ and qrcode 8.2. No production systems changed.

## Run

```sh
python -m pip install -r requirements.txt
python -m tcdc serve
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch09_smoke.py
node --check tcdc/static/commerce.js
```

Existing merchant APIs and QR flows are documented in docs/BATCH-08-README.md and earlier batch notes. After publishing a catalogue, open `/store/{catalogue_id}` or `/q/{qr_id}` and select “Search, compare and prepare basket”. The commerce page is `/commerce/store/{catalogue_id}` or `/commerce/q/{qr_id}`. QR-filtered pages preserve their product/collection scope and physical context display.

## Guest interface

Search by published item name, displayed description or specification/attribute value; filter by category and product/service type; compare up to three products or services; choose a published variant, add/remove basket lines, change quantities and prepare a server-calculated subtotal. Basket state stays in sessionStorage (per tab, destination and publication), with an in-memory fallback; no personal data, credentials or payments stored. A new publication uses a new basket key. Up to 50 distinct entry/variant lines and 100 units per line. Free browsing without JavaScript remains available; interactive controls require JavaScript. There is no guest contact collection or account creation.

## Estimate API

POST `/api/v1/public/commerce/{store|q}/{id}/quote` with JSON `{"version":1,"lines":[{"entry_id":"<published entry id>","variant_sku":null,"quantity":1}]}`. For variant products, choose the exact published SKU. Only current published content is used; draft changes are excluded. Stale version returns 409, unavailable QR/catalogue or out-of-scope entry returns 404, invalid line/variant/quantity returns 400. No client-provided prices accepted. A variant-specific price overrides base discount and tier pricing; otherwise fixed discount followed by applicable quantity tier, independently per entry/variant line. Currency totals are separate, never converted. Hidden-price storefronts and price-on-request entries do not support estimates. Presentation hiding is not data confidentiality in the existing public catalogue API. All calculations use integer minor units. Estimate excludes tax, delivery, stock checks/reservations and fulfilment. No order/payment is created. This is a read-only calculation, not a binding quote. The public catalogue still has only display mode enabled.

## Validation and limitations

138 automated tests (124 inherited + 14 new), 13 real loopback HTTP checks and JS syntax check passed. No new database migrations: seven inherited files preserved unchanged. Browser interaction, accessibility and responsive acceptance not certified; Batch 07 environment blocker remains. Search, comparison and sessionStorage functionality are implemented but not browser-tested. Guest checkout is preparation only; optional customer identity, consent, delivery/contacts, inventory and schedule enforcement, taxation, actual checkout, order creation, payments, advanced search and production rate limiting remain outstanding. SKU override/tier precedence, client basket limits and provisional stack require approval before production. No paid infrastructure activated.
