# TCDC Batch 05 — Product and Service Management v0.5.0

Cumulative independent local prototype. Python 3.11+, SQLite with JSON functions, WSGI. Production architecture remains unapproved. Previous API documentation: `docs/BATCH-04-README.md`, `docs/BATCH-03-README.md`.

## Run locally

```sh
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch05_smoke.py
python -m tcdc migrate
python -m tcdc serve
```

Loopback only, default http://127.0.0.1:8080. Use synthetic accounts. Stop application and back up existing database before migration; 0004 is additive. Roll back by restoring verified backup, not by running older code against a newer DB.

## Product detail API

`GET` and `PUT /api/v1/businesses/B/catalogues/C/entries/E/details` require owner/manager bearer session. First create product/service entry through Batch 04 API. GET returns details or null. PUT replaces entire detail document; omitted fields reset to defaults. Send current catalogue revision from GET catalogue detail. Stale updates are rejected. Catalogue publication remains a separate explicit action. Example PUT:

```json
{
  "expected_revision": 2,
  "details": {
    "sku": "SHIRT",
    "description": "Cotton shirt",
    "specifications": {"Material": "Cotton"},
    "attributes": {"Fit": "Regular"},
    "variants": [{"sku": "SHIRT-BL-M", "options": {"Size": "M", "Colour": "Blue"}, "amount_minor": 12500}],
    "media": [{"kind": "image", "url": "https://merchant.example/shirt.jpg", "alt": "Blue shirt"}],
    "price": {"currency": "KWD", "amount_minor": 15000, "discount_minor": 14000, "bulk": [{"min_quantity": 5, "unit_amount_minor": 12000}]}
  }
}
```

Amounts are integer minor units. KWD 15000 = 15.000 KWD. The response includes derived `minor_unit_digits` (read-only; omit it on PUT). Currency list is provisional: USD/EUR/GBP/AED/SAR/QAR/INR/BDT/KES (2), KWD (3), UGX/JPY (0). Null price means unpriced, not zero. Discount is a fixed reduced base price; bulk tiers are ascending minimum quantities with non-increasing unit prices. Variant amount is a display override in base currency; discount/bulk applies to the base display price, not automatically to overrides. No checkout calculator, taxes, currency conversion, schedule, or stacking of promotions is implemented. SKU uniqueness is within one entry, not tenant-wide. Variant SKU is an identifier within the product; durable variant IDs and stock links require Batch 06 design.

All detail fields are publishable merchant content, not private cost or supplier records. Media is only an external HTTPS reference and descriptive metadata; URLs are not fetched, embedded, checked for existence or moderated. Do not enter secrets or private URLs. The public projection adds details only to entries that have them, and published JSON stays immutable. Editing/removing draft details does not remove a prior publication; unpublish or republish to withdraw it. Deleting an entry cascades its draft detail record. Archived catalogues reject edits.

## Status

78 automated tests (61 inherited, 17 new) plus 18 real HTTP smoke checks. Local verification only. See docs/BATCH-05-COMPLETION.md. No cloud resources, payment processing or production release.
