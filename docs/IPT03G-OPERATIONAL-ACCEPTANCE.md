# IPT-03G — deployment architecture and operational acceptance

## Integration baseline

PRs #4–#9 were merged into their respective stacked bases, but main 15db886e040263c9d5a9c7d719c0f10b7cf162d5 contained only IPT-03A. The verified cumulative IPT-03F commit e653cb8c029529bdcbbf567968d57060cefcc58c supplied 38 changed/new blobs relative to main, with no main-only files or migration differences. Bring those exact blobs forward in a distinct reconciliation commit on a new branch off main, then add IPT-03G. Do not silently equate stacked merge status with main integration. No direct write to main; separate owner merge and deployment authority.

## Proposed deployment topology (not ratified for production)

One independent TCDC service, loopback synthetic WSGI/Gunicorn (Linux) behind a future approved TLS ingress; explicit PostgreSQL connection budget, durable worker process, canonical DB media and private object custody; environment-specific service credentials and aggregate monitoring. Local SQLite is rehearsal only. PostgreSQL pool and app/worker are tested on an isolated disposable PostgreSQL 16 service; actual Gunicorn + pooled PostgreSQL production integration remains open. No external provider, region, DNS, TLS, object bucket, secret vault, service account, persistent telemetry or production database is provisioned. No automatic migration on bounded startup. Actual commercial activation remains disallowed.

## Executable acceptance

Portable: from repository root with supported Python 3.13 and installed requirements, run:

    TCDC_ENV=test PYTHONPATH=. python scripts/ipt03g_local_acceptance.py

Creates a fresh temporary staging workspace; does not consume, mutate or delete any operator workspace. Real loopback HTTP, readiness/host/forwarded header denial, private metrics, bounded durable worker execution and queue threshold, monitoring privacy, scenario budget, offline snapshot/restore and quarantine, all thirteen release gates open. Produces aggregate JSON with explicit non-exercised scope. Runs in Linux local CI and separate Windows Python 3.13 workflow. Windows does not qualify POSIX media, secrets or Gunicorn.

PostgreSQL: existing isolated runner workflow executes all preceding migration, schema, pooled domain, media, worker, secret and observation checks; final IPT-03G script uses the same disposable pooled schema to verify real HTTP, anonymous media denial, internal canonical replica recovery, durable worker and aggregate observation together, pool cleanup and NO_GO. It intentionally requires the predecessor synthetic data; no arbitrary DB and not a standalone local production launcher. Linux bounded runtime workflow separately covers real Gunicorn HTTP, SIGTERM and quarantine. The portable runner uses WSGI reference server, not Gunicorn or browser.

## Release controls

Synthetic pass is not hosted staging certification. Preserve all 27 SQLite and 27 generated PostgreSQL migration files and manifest hashes. No provider spend, external integration, production data, payment, actual customer actions or commercial obligations. RB-01–13 remain open. Production NO_GO even if every synthetic check passes. Owner must ratify topology, provider/region, capacity budget, least-privilege service identities, TLS/reverse-proxy trust, isolated staging, secure storage, credential rotation, encrypted DR/RPO/RTO, independent security/browser/accessibility/operational acceptance and release procedure before hosted activation. Rollback now means refuse startup/quarantine and restore rehearsal only; no actual production rollback qualified.

Next roadmap block after verified IPT-03G institutional synthetic acceptance: IPT-04 identity, authentication, MFA and institutional access controls. No automatic progression.

Windows acceptance correction: the first hosted Windows runner was rejected by the existing ambient PostgreSQL configuration guard before any workspace was created. The SQLite-only Windows CI step now explicitly removes inherited PG* environment variables in its own disposable shell. Application guard remains intact; no credentials printed or external connection attempted.
