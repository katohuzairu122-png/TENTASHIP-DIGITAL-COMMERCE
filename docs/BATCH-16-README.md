# TCDC v0.16.0 — Commercial Licensing and Monetization

Cumulative local Python/SQLite prototype extending v0.15.0. Install `pip install -r requirements.txt`, run `python -m tcdc serve`, and open `http://127.0.0.1:8080/merchant` on a host that allows loopback browsing. The Licence section shows the selected business's effective licence state, term, plan and recorded usage. Existing merchant authentication is reused. The merchant licence API is read-only; it cannot issue, renew or alter a licence.

## Provisional plan catalogue (no prices approved)

| Plan | Catalogue records | Branch records | QR destinations | Orders eligible | Commercial requests eligible | White-label eligible | Dedicated requested eligible |
|---|---:|---:|---:|---|---|---|---|
| Starter | 2 | 1 | 10 | Yes | No | No | No |
| Growth | 10 | 5 | 100 | Yes | Yes | No | No |
| White label | 25 | 10 | 250 | Yes | Yes | Yes | No |
| Enterprise | 100 | 100 | 500 | Yes | Yes | Yes | Yes |

These are provisional technical test limits, not actual commercial offers. Record counts include archived catalogues and retired QR destinations. Existing application capacity ceilings still apply. Feature eligibility does not activate any merchant mode. White-label and dedicated eligibility are metadata only: no removal of Tentaship branding, domain changes, separate deployment or infrastructure provisioning occurs. No monetary price, tax, billing obligation or real subscription is created.

## Local operator workflow

The following commands are for synthetic local development businesses only. Substitute a valid local business ID. Trusted operating-system access to the local database is the administrative trust boundary; the operator label is a declaration, not a verified institutional identity.

```sh
python -m tcdc.licence_cli issue BUSINESS_ID --revision 0 --operator local-admin --reason 'Synthetic test' --plan growth --days 30
python -m tcdc.licence_cli renew BUSINESS_ID --revision 1 --operator local-admin --reason 'Synthetic renewal' --days 30
python -m tcdc.licence_cli suspend BUSINESS_ID --revision 2 --operator local-admin --reason 'Synthetic suspension'
python -m tcdc.licence_cli resume BUSINESS_ID --revision 3 --operator local-admin --reason 'Synthetic restoration'
python -m tcdc.licence_cli terminate BUSINESS_ID --revision 4 --operator local-admin --reason 'Synthetic termination'
```

Each action validates the current revision and writes a unique immutable history event in the same transaction. Expiry is computed from the authoritative term, not a scheduled job. Renewal extends the later of current expiry and current time, by 1–366 days per action; renewal does not resume a suspended licence. Termination is irreversible through the CLI. Enterprise issue optionally accepts `--deployment dedicated_requested`, which only records intent. Plan changes, signed licence files and reinstatement of terminated licences are not implemented.

## Enforcement and continuity

Assigned licence status and plan entitlements are checked in the same write transaction as new catalogue creation (including industry presets), branch creation, QR creation, publishing, order enablement/submission and commercial-request enablement/submission. Quotas are checked against committed records; concurrent creation cannot exceed an assigned limit in the tested SQLite configuration. Unassigned local prototype tenants retain inherited functionality, not an issued commercial licence. The runtime still blocks production configuration. Suspended, expired or terminated assigned licences cannot use the protected new-write paths; current published catalogues, tracking, historic financial records, existing-order processing and withdrawal remain accessible. Existing idempotent order/request retries remain available. Existing booking resource creation, QR reactivation, catalogue draft editing and other unlisted actions are not licence-gated. Production default-deny coverage remains pending. Read-only API: `GET /api/v1/businesses/{id}/licence` for owner/manager; staff and foreign tenants denied. Merchant cannot self-grant through HTTP.

## Validation

`python -m unittest discover -s tests -v` — 221/221 tests (211 inherited + 10 new). Two inherited historical-schema fixtures explicitly mock the new gate only while creating pre-licensing test data; seven migration-count assertions now expect 11. No earlier SQL migration modified. `PYTHONPATH=. python scripts/batch16_smoke.py` — 15/15 real HTTP checks. `node --check tcdc/static/merchant.js` passed. See `docs/batch16-tests.txt`, `docs/batch16-http.txt` and `docs/BATCH-16-COMPLETION.md`. Browser acceptance remains outstanding; earlier environment restriction unresolved.

## Remaining work

Owner-approved commercial terms, prices and quotas; billing provider integration, subscription checkout, invoices, automated renewals, verified payment events and reconciliation; plan upgrades/downgrades, trials and grace periods; actual white-label rendering and dedicated deployments; institutional authentication, remote admin and complete entitlement coverage; production security, legal review and browser acceptance. No production change, paid service or real financial operation performed. Next: Batch 17 — Institutional Platform Control Console.
