# CF-02C — Private R2 replica

Implements the existing ImmutableObjects protocol via an injected S3-compatible client.
Cloudflare R2 supports conditional PutObject with If-None-Match: *.
Only opaque keys and 1–524288 byte payloads are accepted. Existing objects are
read back and compared; conflicts fail closed. No listing, deletion or public URLs.

Use a trusted, explicitly constructed Cloudflare R2 S3 client with scoped private
bucket credentials, TLS, bounded timeouts, and SDK support for IfNoneMatch.
The adapter does not construct clients, load credentials or enable runtime access.
Do not configure a public bucket. Existing media custody retains authoritative
database ownership and digest validation. No production integration or migration
is performed in this PR.

Unit tests use a synthetic S3-compatible fake, not a live Cloudflare bucket.
Live conditional-write and restart tests, credential wiring, and integration into
MediaReplica remain release gates. No claim of provider-enforced retention.
