# STAGING-03 — Access-gated synthetic staging preparation

Existing Cloudflare account inspection, 2026-12-19: tentaship.com is active;
the Zero Trust organization auth domain is
infinicus-security-preview-pages.cloudflareaccess.com. Two unrelated Pages
Access applications exist. No Commerce Access app or Worker script was found.
Do not alter the unrelated preview policies.

Proposed dedicated host: commerce-staging.tentaship.com. This is an engineering
proposal, not an authorized DNS change. An approved exact tester email list
is required. No wildcard, Everyone, bypass or service-token policy.
One-hour Access session maximum. Configure a dedicated full-host self-hosted
Access application, exact allowlist, verified AUD, no alternate hostname
or path bypass. Use a restricted staging-only Worker and keep workers.dev,
version/preview URLs, Cron, production and all other routes disabled.
Ensure static assets run Worker first on every route; bypass edge caching.

The new explicit restricted-staging composition validates the Access assertion
with RS256, pinned issuer/JWKS URL, audience, time, human identity and explicit
email allowlist before application data or assets are accessed. Same-origin
mutations are required. Access is an outer gate, not a replacement for
merchant or institutional authentication/authorization. Local loopback mode
is unchanged. Production and staging scheduled execution remain disabled.
No live Access JWT/IdP acceptance is claimed. The JWT gate requires hosted
regression and genuine Access browser validation before deployment.

Secret custody: generate the MFA custody key with a trusted CSPRNG, 32 bytes
represented as 64 hex characters; use the dedicated Worker's encrypted
secret binding, never source, output, shell history or chat. Record rotation
and recovery custody separately; replacing a key after enrolling MFA accounts
invalidates encrypted factors unless an approved rotation procedure is used.
Store the approved exact tester email JSON array as a secret, and configure
the verified Access audience and previously initialized namespace independently.
Do not reuse existing INFINICUS or production secrets. Never copy the values
into repository configuration. The contract remains non-deployable with
unresolved AUD/namespace; no secrets were created or submitted in this step.

Required external actions: approve exact host and tester list; verify policy
and origin boundary; establish secret custody; deploy only a validated
restricted artifact with disabled alternate URLs, and run actual authenticated
and unauthenticated browser, storage and transaction acceptance. No public
release, paid subscription or production resource modification.
