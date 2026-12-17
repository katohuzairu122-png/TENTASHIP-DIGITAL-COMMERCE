# CF-06A — local D1 runtime acceptance

Adds an isolated Miniflare/workerd D1 binding test alongside the existing SQLite
contract double. No Cloudflare account, credentials, deployment or paid resources
are required. The harness uses temporary persisted storage and disposes/recreates
the runtime to test local persistence. The Worker has no functional HTTP routes.

All 33 original SQLite migrations are checksum-verified against the existing
manifests and split using the same SQLite complete_statement algorithm as the
Python migration runner. Each migration and its checksum record are executed
in one D1 batch. Any unsupported statement fails the test with its migration
name; historical SQL is not changed. Reapplication, foreign key checks,
concurrent capacity claims, idempotency, rollback and restart are exercised.

The pinned direct Miniflare version is a rehearsal choice, not a production
compatibility-date decision; transitive dependencies are not lockfile-pinned.
Hosted execution is required to establish results. Local Miniflare success
does not establish geographically distributed Cloudflare durability, actual
production D1 migration support, or compatibility with interactive Python
transactions. No production database adapter or commercial runtime is enabled.
