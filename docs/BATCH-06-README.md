# Tentaship Catalogue & Digital Commerce — v0.6.0

Batch 06 extends the cumulative Batch 05 source; independent provisional Python 3.11+/SQLite/WSGI runtime, standard library only. No hosted or paid services are configured. No loyalty or Studio dependencies.

## Run locally

```sh
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch06_smoke.py
python -m tcdc --help
```

See `docs/BATCH-05-README.md` for inherited catalogue and product API instructions. See `tcdc/__main__.py` and `config/development.env.example` for runtime configuration. Use synthetic accounts and isolated data only.

## Inventory API

All paths are relative to `/api/v1/businesses/{business_id}/branches/{branch_id}/inventory`. Bearer authentication required. Owners/managers may write; staff may read only in their assigned branch. Other tenants receive no private records.

| Method | Path | Purpose |
|---|---|---|
| GET | / | List stock (first 100; truncation indicated) |
| POST | / | Create stock item at branch |
| GET | /{item_id} | Stock and current availability |
| POST | /{item_id}/reconcile | Revision-checked stock count/configuration |
| POST | /{item_id}/reservations | Internal hold, idempotent request key |
| POST | /{item_id}/reservations/{reservation_id}/release | Release hold |
| POST | /{item_id}/reservations/{reservation_id}/consume | Consume once |
| POST | /{item_id}/expire | Reconcile expired holds |
| GET | /{item_id}/history | Latest 100 immutable audit events |

Create payload: `{"catalogue_id":"<id>","entry_id":"<id>","variant_sku":"M","on_hand":10,"threshold":2,"schedule":null}`. Omit variant SKU for products without variants. Stock identity is stable across branches; product variants with existing inventory cannot be removed, renamed to a different normalized SKU, or assigned different normalized option combinations. This is a provisional linking approach, not a comprehensive product master or variant migration workflow.

Reconcile payload: `{"expected_revision":1,"on_hand":12,"reason":"physical count"}`. Optional threshold and schedule updates. Weekly schedule is null (unrestricted), [] (closed), or windows such as `[{"weekday":0,"start_minute":540,"end_minute":1020}]`; Monday=0, local branch timezone, split overnight windows. DST follows local wall clock; no holiday exceptions.

Reserve payload: `{"request_key":"internal-request-1","quantity":3,"ttl_seconds":900}`. TTL 1–3600 seconds, integer quantities. Available = on hand minus unexpired held units. Expired holds do not consume availability; explicit sweep or successful stock mutation records expiry. Failed transactions roll back expiry audit changes, too. Consumption is a private stock operation, not payment, order acceptance or customer fulfilment. No public reservation route. Public catalogue snapshots remain unchanged. Low-stock indicator uses available <= threshold; no notification dispatch.

## Status

100/100 automated tests; 27/27 real loopback HTTP checks. See evidence in docs. No production migration, hosted CI, browser acceptance, public availability overlay, scheduled expiry worker, inventory transfers, fractional units, purchase-order integration, replenishment notifications or full pagination. All prior batch gaps remain open. Production stack, cost, retention and commercial activation decisions remain outstanding.
