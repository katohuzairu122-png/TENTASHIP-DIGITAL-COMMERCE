# PC-01 — Production architecture decision instrument

**Status: proposed, not ratified.** INFINICUS LLC / TCDC v0.21.0. RB-01 and OD-01/02 remain open. A local workspace is not an approved production or hosted staging environment. No cloud account, GitHub repository, DNS, budget or service has been created.

## Recommendation and alternatives

Retain the tested Python modular-monolith domain engines and WSGI interface. Evaluate a supported Python runtime, a production-grade WSGI server behind a TLS reverse proxy, PostgreSQL as the transactional authority, private S3-compatible object storage, and a separately operated durable background worker. Preserve the existing tenant IDs, domain rules, public catalogue snapshots and immutable event histories. Prefer one deployable service initially rather than a microservice rewrite. This is a candidate architecture; version pins, provider selection and deployment design are not approved. The current reference server and SQLite remain local-only.

| Alternative | Advantage | Risk / tradeoff |
|---|---|---|
| A: preserve Python + port to PostgreSQL (recommended for evaluation) | Reuses domain implementations and regression suite | Requires deliberate SQL/locking/backup port and renewed acceptance |
| B: rewrite on existing Tentaship Worker/TypeScript ecosystem | Potential operational alignment | Substantial rewrite, new concurrency and runtime semantics, repeated acceptance; avoid shared loyalty DB |
| C: single-instance SQLite product | Minimal initial migration | Single-writer operational constraints, failover and recovery design still required; not selected for general multi-tenant service |

No provider or exact technology versions selected. Evaluate managed Postgres versus self-managed hosting with documented isolation, restore, staffing, availability and total monthly expenditure. Do not reuse Tentaship Loyalty or Studio databases, credentials, storage buckets or billing records. Sharing an organization or vendor account must not imply shared application authority.

## Proposed environment topology

- Independent repository: proposed `tcdc` (name and account unapproved). Version-controlled immutable migrations and reproducible release artifacts. Separate identities for CI, deployer, migration runner and runtime; protected branches and evidence-based approvals.
- Dev: synthetic data, local SQLite reference, no outbound financial calls. Local staging rehearsal: fresh isolated workspace with explicit init/status/serve. Hosted staging: separate DB, private object store, keys, DNS and service account; synthetic data; default deny external delivery. Production: separate account/project or strictly isolated resources, managed secrets, TLS, least privilege, validated migrations, audited backups, incident response and approved budgets. No cross-environment credential reuse.
- Ingress: TLS, request limits, authentication rate limits, controlled forwarded headers, no direct runtime access. Runtime: stateless request handlers, bounded DB pool, explicit transaction ownership. Jobs: separately deployed worker, idempotent effects, lease recovery and dead-letter handling. Objects: private, tenant scoped metadata, authorized uploads and delivery, quarantine/moderation and lifecycle policy. Logs: request correlation, redact credentials and customer records. Metrics: DB pool, queue lag, latency, errors, costs and backup age. Production monitoring not implemented.
- Deployments: explicit migration job before start, immutable build, schema manifest verification, smoke tests and rollback decision. Rehearse forward-compatible expand/contract migration and point-in-time restore; no blind reverse migrations. Establish encrypted offsite backups including objects and key rotation.

## PostgreSQL port gates

1. Freeze the SQLite baseline and archive checksums; create a separate PostgreSQL migration lineage after owner approval. Inventory all table constraints, relationships, indexes, trigger conditions and default values; static heuristic output `PC01-PORT-INVENTORY.json` is a starting point only.
2. Define a persistence interface with explicit transactions, parameterized SQL, typed row mapping and exception translation. Preserve tenant composite keys. Replace SQLite-specific `?`, `INSERT OR REPLACE`, PRAGMA and trigger `RAISE` syntax with reviewed PostgreSQL equivalents, not blind textual substitution.
3. Replace SQLite writer serialization (`BEGIN IMMEDIATE`) with explicit row locks, consistent lock ordering, guarded atomic updates and, where required, serializable retries or exclusion constraints. Prioritize order acceptance, stock holds, booking overlap, payment/refund limits, quota allocation, licence and governance control reads. Recheck publication and mode state inside the same transaction. Test concurrent writes in actual PostgreSQL with independent connections and repeatable contention tests.
4. Port readiness, migrations, recovery, queue claiming and audit invariants. No production data imported. If data migration is required later, rehearse only with synthetic exports and compare counts, tenant foreign keys, currency totals, timestamps and event history.
5. Compare API contracts and run every regression plus adversarial, transactional load, browser and security tests against the candidate persistence engine. Obtain explicit staging approval before provisioning, then independent security review and owner authorization before production.

## Owner decision matrix

| ID | Proposed choice | Approval required |
|---|---|---|
| OD-01 | A: Python domain retention + PostgreSQL port; independent repository | Select approach, repo and maintainers |
| OD-02 | Independent staging and production services, private objects and separate worker | Provider, region, isolation model, budget ceiling, backup/monitoring cost |
| OD-03 | Narrow first pilot: QR display and catalogue first; ordering only after RB-04 closes | Pilot industries and enabled modes |
| OD-04 | Tentaship-branded TCDC, separate domain/subdomain | Domain and brand approval |
| OD-08 | Candidate targets for review: p95 read <= 300ms and write <= 500ms under agreed workload; 99.9% monthly availability, RPO <= 24h, RTO <= 4h | Workload, targets, measurement window, cost and recovery requirements |

OD-05/06/07 remain governed by Batch 20 and later production completion batches. No targets in this document are measured or approved promises. No decisions are inferred from the instruction to proceed.

## PC-01 exit assessment

- Implemented: architecture inventory, isolated local staging CLI and checks, regression and local staging rehearsal.
- Outstanding: actual production persistence adapter, PostgreSQL migrations, production WSGI runtime, container/IaC, provider telemetry, secret management, hosted deployment, owner ratification. These are not closed by this package. The new staging guard applies to its explicit CLI; it is not an OS sandbox and the inherited local commands remain available. It cannot verify that data is synthetic and does not defend against a malicious local filesystem operator or concurrent path replacement. Do not expose it publicly.
- Production NO-GO remains in force. Do not change existing Tentaship projects.
