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

## STAGING-03 activation — 2026-12-19

Owner explicitly authorized the exact host and one named tester, secure secret
custody and restricted deployment; public and production activation prohibited.
The exact tester address and secret values are intentionally omitted here.

Deployed source: fcca86ec11c75cfd3a9e0e5ccd5cb2b9d04245ac. All eight hosted
workflows passed before deployment, including security/D1 50444934641 and
browser 50444934771. PR #41 remained open; the deployed source is pinned to
its tested head, not asserted to be merged into main.

Cloudflare API read-back evidence:
- Dedicated self-hosted Access app 6e675103-7ffd-41db-a607-7059c07f9687,
  one exact-email allow policy 41924e07-6331-4142-9827-7cd135f1d743,
  one-hour session, existing OTP identity provider. No bypass/service policy.
- Uploaded complete reachable module graph (34 modules) and 17 allowed
  frontend assets from the tested commit via multipart Worker/asset APIs.
  Worker-first asset routing was specified in upload metadata; independent
  read-back of asset routing settings was not available from settings/version
  responses. Live asset-denial testing remains mandatory.
- Worker tentaship-commerce-staging, version
  71154223-dcb8-4545-995a-9be7d16c2546, deployment
  2d26c6f1-cdec-440c-a4d7-1fc0e65bbbdf at 100 percent.
- Verified D1 and R2 bindings against reconciled staging targets; ASSETS
  binding present. CSPRNG-generated 32-byte custody key submitted directly
  as encrypted secret_text; exact tester list also submitted as secret_text.
  Both names verified by the secrets API. Neither value returned or written
  into source. No independent recovery escrow has been established: do not
  enroll real institutional accounts before custody recovery is approved.
- workers.dev and version previews disabled; zero scheduled triggers.
- Dedicated cache bypass for exact host only, rule
  512021e67d324bfd9a32d5bf3f614db9 in ruleset
  3a1eb4b3a94a4237ab33ec21d7715bfb.
- Attached only commerce-staging.tentaship.com (domain
  bd59897d5107684ca8f48dd5a224b38db12d061b); no other Worker domains.
  Cloudflare returned a certificate ID; browser TLS readiness not independently
  established. Existing unrelated Access applications unchanged.

No authenticated live browser session was available to the execution context.
An unauthenticated HTTP retrieval attempt could not access either the merchant
orders page or the asset route; the tool did not return an HTTP status or an
Access redirect. This is not proof of denial. Owner must test incognito
unauthenticated access, then authenticate with the authorized email and verify
page and asset delivery. Application authentication and MFA remain separate
from Access. The candidate is synthetic staging only; no production domain,
production credentials, real merchant/customer data, payment or cron activation.
No historical migrations replayed. Release disposition remains NO-GO.
