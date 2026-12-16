# PCOM-B02 completion — v0.32.0

Date: 2026-12-16. Baseline: v0.31.0 (PCOM-B01). Result: local implementation verified; production NO-GO.

## Delivered

- PCOM-04: atomic synthetic individual onboarding through the existing identity engine, with private declared contact metadata and a private initial commercial profile. Existing email/password authentication reused; actual phone ownership and identity remain unverified.
- PCOM-05: authenticated profile creation/listing, scoped by existing owner/manager memberships; request-key replay protection; independent tenants and B01 eligibility; B02-enrolled accounts blocked from creating unclassified businesses through the legacy route. New signup uses one transaction for the account, business, membership, classification, location and creation record.
- PCOM-06: automatic structural default operational branch for each new commercial profile; additional owner-managed locations, private labels and generic public operational labels, scoped owner/manager reads and no address/pickup activation. Existing branch inventory reused; legacy branch creation blocked for B02-managed profiles. Historical tenants retained without automatic changes.
- Mobile-first local onboarding page `/merchant/personal`, profile list and location management; memory-only bearer session; existing merchant console preserved. Full PCOM dashboard and catalogue UX deferred to B03.

## Verified evidence

- `pcom-b02-regression.txt`: 377/377 passed (365 inherited + 12 new), 67.854 seconds. Initial run 376/377; stale staging fixture expected 21 rather than 22 migration entries after deleting the newest migration. Corrected only the fixture expectation; guard unchanged. Initial run retained separately.
- `pcom-b02-unit.txt`: 12/12 new tests passed. Initial private-public QR test fixture omitted a catalogue entry; corrected fixture, not runtime enforcement.
- `pcom-b02-http.txt`: 35/35 actual loopback checks passed. Initial test used the wrong legacy QR route; corrected test to use the existing route. `pcom-b02-inherited-b01-http.txt`: 26/26 inherited B01 checks passed.
- `pcom-b02-upgrade.txt`: 8/8 checks against historical v0.31.0 data seeded with actual earlier code. 65 inherited tables, 50 rows preserved, repeat and failure rollback verified.
- `pcom-b02-migrations.txt`: all 22 inherited SQL migrations byte-identical; migration 0023 appended.
- `pcom-b02-js.txt`: 14 JavaScript syntax checks passed. `pcom-b02-static.txt`: 13 static shells and six regional dictionaries checked. `pcom-b02-browser.txt`: real browser navigation blocked by ERR_BLOCKED_BY_ADMINISTRATOR; browser acceptance NOT passed.

## Limitations and decisions

Synthetic local implementation only. Provisional caps of 20 B02 profiles per account, 100 memberships, and 20 branches per tenant; existing licence branch quotas govern additional locations. The default operational branch is a structural draft setup record, not public premises or a commercial entitlement. Phone format is checked, not verified; no real addresses or personal data should be supplied. Declared name and phone cannot be changed through repeated profile creation; verified recovery/update and retention workflows remain outstanding. Legacy/B01 profiles and legacy local accounts retain compatibility; existing branch labels are not automatically sanitized. Global production default-deny onboarding, migration and privacy review remain necessary. No actual pickup, payment or commercial activation. Location edit/delete and default switching not implemented. Operating-model changes do not silently relocate inventory. Existing merchant console requires separate sign-in; mobile design and live browser acceptance not certified. PostgreSQL port, infrastructure, pricing, legal/identity verification, and all applicable release gates remain open. No signed institutional ratification, expenditure, live data processing or production authorization inferred.

Next: PCOM-B03 (PCOM-07–08), v0.33.0. Preserve the 23 migrations and existing commercial engines; build simplified mobile merchant dashboard and catalogue/inventory workflow.
