# TCDC-11 — Completion evidence (v0.11.0)

Status: implemented and locally tested, partial batch coverage; owner policy and browser acceptance pending.

- 11A: Product reservation request, merchant confirmation with real temporary stock hold, cancellation/release, effective expiry; conversion and automatic expiry reconciliation pending.
- 11B: Appointment resource configuration, guest interval request and atomic merchant confirmation; schedule/capacity calendar, staff and time-zone acceptance pending.
- 11C: Table and room resource booking using same interval engine; dedicated hospitality capacity, party size and resource lifecycle pending.
- 11D: Scoped custom quote request, quantity and requirements, merchant offer with amount/currency/terms/expiry; API tested; UI browser acceptance pending.
- 11E: Revisioned merchant offers, expiry and explicit guest acceptance; no guest counteroffers, negotiation chat or conversion to orders/payments.

Validation: `python -m unittest discover -s tests -q` 172/172; `PYTHONPATH=. python scripts/batch11_smoke.py` 24/24; `node --check tcdc/static/requests.js` passes. Logs packaged. All prior migration bytes compared with Batch 10. New migration 0009 introduces request modes, booking resources, commercial requests and immutable events. Five inherited migration-count assertions advanced to nine; no prior domain test removed. First new stale-publication test failed because publishing an unchanged draft is idempotent; corrected fixture to change draft before republishing and reran full suite. No browser test or hosted environment validation claimed. Local-only prototype; no live transactions or changes to Tentaship Loyalty/Studio. See README for unresolved decisions and operational limitations.
