# Batch 05 — encrypted R2 offline recovery rehearsal

Reuse the existing SQLite snapshot and quarantined restore machinery. Export
bounded (32 MiB) synthetic snapshots as independently AES-256-GCM encrypted
chunks. Publish the encrypted manifest last; the caller must retain its content
address and encryption key separately. AAD binds chunk order and backup context.
Recovery verifies content hashes, authentication, chunk sizes, canonical
database checksum, migration hashes, integrity and media before quarantining
the restore and invalidating reusable credentials through the existing routine.

No production data, automatic restore, scheduled upload, bucket provisioning,
retention/deletion or key management is authorized. Orphan objects after a failed
export require a separately approved lifecycle policy. This is a backup
transport, NOT durable database commit storage. The SQLite source remains local.
FakeR2 tests exercise recovery, wrong keys, missing chunks, corrupt manifest and
path/environment restrictions, not provider persistence. Live private-bucket
testing, backup key custody, recovery objectives, and authoritative D1/DO
durability remain release gates.
