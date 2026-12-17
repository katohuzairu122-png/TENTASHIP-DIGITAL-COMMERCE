# MVP-CF-01 — Cloudflare-only packaging (synthetic rehearsal)

Owner direction: no Hetzner or separate VPS. Preserve the Python WSGI domain and existing transaction and tenancy guarantees. This branch packages the existing Gunicorn runtime into an unprivileged container and exercises it on an isolated Docker network. The explicit synthetic flag is not production authorization. Startup creates only a fresh temporary synthetic database; restart discards it. No commercial data may use container disk.

Cloudflare gateway deployment is intentionally blocked: the current bounded app accepts loopback only, and the authoritative database, authenticated bridge and trusted HTTPS origin have not been implemented. No Worker configuration or paid resource is created. CF-02 must choose and validate a durable transactional Cloudflare data architecture; D1 is not a drop-in SQLite connection. CF-03 must implement authenticated Worker routing, public HTTPS origin and QR behavior. Production startup remains rejected. Existing migrations are unchanged.

Acceptance: Docker build, rejection of unauthorized and production modes, readiness/liveness, landing/static assets, restart and stop. Hosted evidence pending. No claim of Cloudflare-hosted execution or production compatibility until tested there.
