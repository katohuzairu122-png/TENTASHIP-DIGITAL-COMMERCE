# CF-02 batch 04 — synthetic R2 runtime composition

The existing WSGI media dispatcher remains the only application access boundary.
MediaReplica now accepts an explicit R2PrivateObjects instance with an isolated
workspace namespace. Existing local replica configuration remains unchanged.
The canonical DB record and published snapshot must still authorize and verify
bytes before any remote replica access. Missing objects are populated lazily;
corrupt objects fail closed and are never overwritten.

build_r2_app composes the existing app for test environments only. It restricts
the endpoint to the Cloudflare account hostname, enforces a dedicated synthetic
bucket naming convention, and uses the existing protected secret-file reader.
The injected factory must map the supplied credentials to an SDK with TLS,
bounded timeouts and conditional PUT support. No SDK dependency or actual
credential/provider provisioning is introduced here. Bucket naming does not prove
privacy or ownership; verify those before authorizing live tests.

Tests use FakeR2 and mocked secret reading. Recreating the adapter against the
same fake demonstrates namespace continuity, not actual provider durability.
No startup entrypoint, live deployment, media migration, or production activation.
Batch 05 database backup and recovery remain separate release gates.
