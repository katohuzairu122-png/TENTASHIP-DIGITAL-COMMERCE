# CF-02A/B — D1 transaction compatibility first slice

The current Python engine uses interactive BEGIN IMMEDIATE, intermediate reads,
conditional writes and cross-connection publication reads. D1 batch is not a
drop-in replacement. This isolated command probe implements an atomic capacity
claim using a conditional insert and trigger, with tenant-scoped idempotency.
It is suitable for investigating tracked inventory and weighted booking capacity.

No existing migrations are altered. Probe schema is not the commerce schema.
A SQLite-backed binding double exercises SQL semantics, replay, isolation,
capacity rejection and rollback; Promise.all checks competing submissions but
the double serializes synchronous batches. This is not a live D1 concurrency
or persistence test. No runtime or HTTP route is enabled.

Remaining gates: execute against a real isolated D1 runtime; verify trigger and
migration support; map actual order and booking domain rules including holds,
authorization and event receipts; prove crash recovery, multi-instance contention
and existing migration compatibility before choosing or enabling the database.
Do not use this probe as a production adapter. No Cloudflare resources created.
