# IPT-02 — PostgreSQL production transition, slice A/B and rehearsal C/E/F

Baseline: PR #1 commit 26d7b6cd4880f50a52b07718b7abf6d95bbad15a. This is a stacked development change, not a merge, production migration, or provider choice. Existing SQLite application remains authoritative and production disabled.

## Implemented

- 27 PostgreSQL 16 migration counterparts in a separate directory, generated reproducibly from the pinned 27 SQLite SQL files. Both source and target checksums are recorded in the PostgreSQL migration ledger. PostgreSQL DDL and ledger changes occur in one transaction. No historical SQLite file is edited.
- All 81 application tables, 54 row triggers, tenant foreign keys, uniqueness, partial indexes and integer-valued checks have counterpart definitions. PostgreSQL BIGINT replaces SQLite integer storage, BYTEA replaces BLOB, identity sequences replace AUTOINCREMENT, JSON text is retained (not normalized), and ASCII NOCASE is represented by an expression index. PostgreSQL primary keys disallow NULL; incompatible historical rows fail transfer rather than being silently repaired. Native PostgreSQL constraints and trigger behavior must be proven on a real server.
- Dedicated loopback PostgreSQL 16 test connector; no arbitrary DSN, no hosted endpoint, no provider credentials, no WSGI activation. Explicit test mode and fixed isolated database/user/schema required. Global transaction-scoped advisory lock serializes cooperative rehearsal writers; read transactions use repeatable-read snapshots. This is a deliberately conservative compatibility prototype, not the final concurrency architecture.
- Synthetic pilot transfer of exact row content from a stable SQLite snapshot into a newly created PostgreSQL schema. The transfer preserves text, bytes, IDs, numeric values, history and sequence high-water marks. Foreign keys remain enabled. Only user triggers in the new target schema are temporarily disabled within the same transaction to avoid duplicate historic notifications, and then re-enabled. Counts and canonical row multiset digests are compared table by table without printing row data. No external source-file import command is exposed. Source ledger is verified but represented by the separate target ledger rather than copied.
- Hosted CI service exercises real PostgreSQL schema, idempotent replay, rollback after failure, exact synthetic pilot copy, immutable history, JSON constraints, FK denial, identity continuation, alerts and two competing writers. A real PostgreSQL server is not installed in the authoring environment; do not claim hosted success until read back.

## Remaining production port work

1. IPT-02C: audit every write path (orders, holds, bookings, payment declarations, quota counters, jobs, revisions, identity and governance) for transaction semantics; replace global serialization with a reviewed lock hierarchy or retry-safe serializable transactions. Validate whole-domain conflicts on PostgreSQL and contention/load. The direct SQL stock probe is not an order acceptance test.
2. IPT-02D: the application still imports SQLite's connect/write and catches SQLite exceptions. Port parameter binding, named/positional row access, INSERT OR REPLACE, NOCASE comparisons, nullable parameter typing, SQLite catalog queries, JSON analytics, boolean sums and integer aggregate return types; retain SQLite regression compatibility. Port health/readiness, job CLI, backup and staging lifecycle. No blind string replacement of arbitrary runtime SQL.
3. IPT-02E: synthetic data only; do not use this copy routine for real customer records. Production snapshot consistency, privacy review, NUL/JSON edge cases, large-dataset streaming, secret invalidation/reissuance, downtime/reconciliation, role/ownership and rollback strategy require approval and separate acceptance. Canonical comparison currently materializes table rows in memory; not large-volume qualified.
4. IPT-02F: real PostgreSQL execution in CI is necessary but insufficient; full application parity, concurrent end-to-end journeys, tenant isolation, independent security, load and disaster recovery are outstanding. All 13 institutional release gates remain open.

## Reproduction

`python scripts/ipt02_compile_schema.py --check`

`python -m unittest discover -s tests -p test_ipt02_schema.py -v`

The workflow `.github/workflows/postgres-rehearsal.yml` creates a disposable runner-local PostgreSQL 16 cluster on port 55432 with a synthetic password, runs the cumulative SQLite pilot, then transfers it to PostgreSQL. There is no shared database migration, external provider, production endpoint or deployment workflow. The initial container-based hosted job was blocked by Docker Hub HTTP 429 before executing any SQL. The replacement uses Ubuntu 24.04 PostgreSQL 16 binaries (installing the distribution package only if missing). Runner image, action tags and test dependency pin are provisional; review and pin production dependencies separately.

Disposition: PARTIAL — PostgreSQL foundation and isolated acceptance harness implemented; application runtime and production cutover remain blocked.
