# PC-10 — Local staging and rollback runbook

Use Python 3.11+ with the pinned local dependencies, a trusted local account and synthetic data only. Do not use a live TCDC/Tentaship database, expose a tunnel or provision cloud services. This is a consistency rehearsal, not a production runtime or filesystem sandbox.

From the extracted candidate root:

```bash
python -m venv .venv
# Activate the environment for your operating system.
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/pc10_rehearsal.py
PYTHONPATH=. python scripts/pc01_staging_smoke.py
python -m tcdc.staging init ./local-staging-pc10
python -m tcdc.staging status ./local-staging-pc10
python -m tcdc.staging serve ./local-staging-pc10 --port 8081
```

The parent directory must exist and the workspace must not. Never reuse an existing initialization path. The explicit launcher checks marker, database path, manifest and integrity; it does not migrate on serve. Generic `python -m tcdc serve/migrate/worker-once/enqueue-demo` with `TCDC_ENV=staging` and direct `python -m tcdc.app` in staging now reject before database creation or migration. Development commands remain unchanged. Trusted local Python imports can still call domain code; these CLI guards are not a sandbox or an adversarial filesystem defense.

`python -m tcdc.release_gate` reports the fixed engineering NO-GO and all open decisions; `--require-production-ready` returns exit 2 while blocked. The existing health/readiness endpoint checks local service/schema availability only. The release gate cannot sign or approve deployment. Do not use the gate's default report exit code as release evidence.

## Rehearsal design

The automated rehearsal builds a disposable historical database with migrations 0001–0020, seeds a user, merchant, catalogue, product, stock, QR, accepted order, offline receipt declaration and confirmed hold. It makes a rollback copy and a separate candidate copy, applies 0021 only to the candidate and verifies all inherited table data with row counts and logical SHA-256 digests. It repeats the migration and injects a deliberately invalid extra migration into an entirely separate disposable migration directory; transaction rollback must remove the probe table and the newly applied migration together. The source and baseline copies remain unchanged. This is not a downgrade of a running database, and no writes made after an upgrade are represented in the old copy.

Separately, initialize a fresh marked staging database, seed synthetic merchant, admin and integration credentials, create an offline snapshot, and restore into a new directory. Check schema and credential invalidation, source preservation and absence of a staging marker in the restored directory. Restoration remains offline: guest tracking hashes are retained; copied identities/password hashes and commercial data remain sensitive. No automatic restoration promotion or production rollback exists. The test intentionally avoids any existing workspace.

## Hosted exit gates (not executed)

After explicit OD approvals and implementation of the chosen production stack: create isolated hosted staging with authorized synthetic data and credentials; establish deployment artifact provenance, environment inventory, budget, monitoring and rollback authority; execute PostgreSQL migration and repeatability checks, independent security tests, browser/device and accessibility journeys, load and soak testing, encrypted offsite backup and recovery rehearsal. Measure RPO/RTO at representative scale and verify operator-controlled recovery of an accepted release. A failed applicable gate or missing approval must stop promotion. A previous local SQLite snapshot must not be treated as a PostgreSQL rollback procedure.
