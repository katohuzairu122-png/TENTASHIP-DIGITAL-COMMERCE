# TCDC v0.18.0 — Global Operations and Compliance

Cumulative local Python/SQLite prototype extending Batch 17. Install dependencies using `pip install -r requirements.txt`, run `python -m tcdc migrate` and `python -m tcdc serve`. Use synthetic data only; production and non-loopback binding remain blocked.

## Batch 18 capabilities

- 18A: provisional English, Arabic and French dictionaries for the regional preferences panel only; explicit locale selection, matched label keys, Arabic RTL direction. No full platform translation, customer language switching, professional/native-speaker review or browser/accessibility certification.
- 18B: tenant-specific preferred locale, region and currency with revision checks and membership authorization. Eight pilot regional codes (KW, US, UG, GB, AE, SA, FR, JP) and eight currency codes with minor-unit metadata (KWD, USD, UGX, EUR, GBP, AED, SAR, JPY). These are preferences and reference metadata only: they do not modify existing prices, order snapshots, branch time zones, tax treatment, legal jurisdiction or currency conversion. Merchant owner/manager can save preferences; staff cannot. No automatic country/currency inference.
- 18C: owner-only counts of catalogue, membership, order, request and financial-event records for the tenant. No personal record export, erasure, automated retention or compliance claims. Changes to regional settings enter the existing tenant audit. No raw customer details in the count response.
- 18D: platform operator may append immutable draft policy revisions (terms, privacy, retention, regulatory) per supported region or GLOBAL. The current expected revision is mandatory, body is bounded to 4,000 characters, SHA-256 digest is stored, and platform events record creation. Auditors can read but not create. Merchant sessions cannot access this register. API only; drafts are not public, effective, accepted, legally approved or enforced. No policy templates purporting to satisfy local law.
- 18E: local OS-authorized SQLite online backup, migration checksum manifest, integrity/foreign-key validation, and offline restore rehearsal into a fresh directory outside the runtime root. Rehearsal invalidates copied merchant sessions and platform credentials without modifying the live database. No server activation or overwrites. Snapshot is database-only and contains sensitive records (including credential hashes and potentially tracking secrets); protect it as confidential. File permissions 0600, directory 0700 on POSIX. No encryption, external authenticated manifest, media snapshot, remote copy, full disaster recovery, scheduling or RPO/RTO certification. Do not export real data using this prototype. The checksum detects accidental changes but cannot prove authenticity if an attacker controls the manifest as well.

## Interfaces

- `/merchant` → Regional preferences (only the panel labels are localized; data counts and the rest of the console remain English).
- `GET /api/v1/global/locales/{en|ar|fr}` returns dictionaries, direction, pilot registry and minor-unit metadata.
- `GET/POST /api/v1/businesses/{id}/regional`: merchant bearer session, owner/manager only; POST body `{"locale":"ar","region":"KW","currency":"KWD","expected_revision":0}` (use current revision for subsequent writes).
- `GET /api/v1/businesses/{id}/data-inventory`: owner only; counts, not data subject export.
- `GET/POST /api/v1/platform/policy-drafts`: separate platform credentials; POST operator only. Body `{"kind":"terms","region":"GLOBAL","content":"Unapproved synthetic draft","expected_revision":0}`. GET returns newest 100 drafts, no pagination. There is intentionally no activation endpoint.

## Recovery rehearsal

With the same local environment/configuration used for migration, choose two new directories whose parent exists. Never use a production database:

```sh
python -m tcdc.backup snapshot /tmp/tcdc-example-snapshot
python -m tcdc.backup rehearse /tmp/tcdc-example-snapshot /tmp/tcdc-example-recovery
```

The rehearsal file is `rehearsal.sqlite3`, not the runtime filename. The source snapshot remains unchanged. Do not connect the rehearsal file to a running application. Recovery rehearsal does not rotate passwords or guest tracking credentials; a production recovery procedure must address all secrets and external integrations.

## Verification

- `python -m unittest discover -s tests -v`: 239/239 (230 inherited + 9 new).
- `PYTHONPATH=. python scripts/batch18_smoke.py`: 16/16 actual loopback HTTP checks.
- `node --check tcdc/static/merchant.js`: pass.
- All 12 inherited migration files unchanged. Migration `0013_global.sql` adds `business_regions` and `policy_drafts`; historical migration-count assertions updated from 12 to 13. No other inherited assertions changed.
- Browser interaction and accessibility remain uncertified. No paid infrastructure, legal certification, live financial transactions or existing Tentaship system modifications.

## Decisions pending

Pilot locales, regional/currency registry, policy categories/limits, backup scope and retention are provisional. Owner must approve launch jurisdictions, translation process, data roles and retention, policy content/acceptance mechanism, legal counsel review, production security controls, encrypted offsite backups, RPO/RTO and continuity procedures. Next: Batch 19 — Integration Infrastructure. Keep external integrations inactive until individually authorized.
