# IPT-03D — durable background worker infrastructure

Baseline PR #6, 4abcae52a1513f083807ffd32d406e9e8ddf721d, all hosted workflows passed. No new broker or migration; existing jobs table and PostgreSQL writer lock retained. Only foundation.noop authorized; no external effect or production launch.

Queue: atomic claim/reclaim and bounded sweep of 32 terminal exhausted records per claim; three attempts; retry delays 2 and 4 seconds before terminal third failure. Lease token and expiry checked inside serialized write transaction, using database attempts rather than caller values. Time sampled after acquiring transaction lock. Repeated/stale completion rejected; no handler execution claim of exactly-once external effects. Unknown jobs/malformed JSON fail and exhaust rather than execute. Quarantine blocks enqueue, claim, finish and inspection.

Worker: explicit marked staging SQLite workspace or explicit pooled PgTestConfig only. Single synchronous no-op per worker. Default 20 cycles, 10 claimed jobs, 2s idle interval, 3 consecutive idle cycles, 60s admission deadline and 30s lease. Hard caps 100 cycles/jobs, 10s idle interval, 10 idle cycles, 300s admission deadline, 60s lease. No busy loop, background thread, automatic start or retry on DB outage. Deadline is checked between operations, not a hard interrupt; current transaction may finish after stop/deadline. SIGTERM/SIGINT request stop and interrupt idle wait. Kill/crash leaves lease for recovery. Operator reruns explicitly. No automatic dead-letter redrive, purge or effectful handler. Status includes aggregate counts, ready/expired, exhausted queued and oldest ready age; bounded dead summary has opaque job ID and normalized failure reason, no payload or lease token. Local CLI only, no public endpoint. Status aggregate scan cost remains to be measured.

Commands on an explicitly initialized synthetic workspace:
TCDC_ENV=staging python -m tcdc.worker status /absolute/workspace
TCDC_ENV=staging python -m tcdc.worker run /absolute/workspace --max-jobs 10
TCDC_ENV=staging python -m tcdc.worker dead-summary /absolute/workspace

SQLite tests include actual child-process exit after durable claim and POSIX CLI SIGTERM drain. SQLite and real PostgreSQL tests cover competing claims, stale completions, exhausted leases, caller attempt tampering, redaction, quarantine and bounded worker behavior. Existing regression and migration checks remain. No production process supervisor, cross-process admission budget, clock-skew qualification, durable heartbeat for long-running tasks, effect ledger/outbox, external task provider, authorized dead-letter redrive or tenant-specific job scheduling. Those require separate authorized work before effectful production use. Production NO-GO.
