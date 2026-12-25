# Official production domain — tentaship.uk (UAT-05E/F)

**Supersedes** the earlier tentaship.com plan. `tentaship.com`, Tentaship Loyalty/Studio, INFINICUS shared resources and `commerce-staging.tentaship.com` are preserved untouched. Status: PREPARED. Nothing below has been executed or authorised; the agent could not read the `tentaship.uk` zone (Cloudflare connector returned 403 for zone reads), so the zone state is UNVERIFIED and is Owner step 0.

## What the repository already provides
| Item | Where |
|---|---|
| Restricted production runtime (`TCDC_ENVIRONMENT=production`, `TCDC_RUNTIME=restricted-production-v1`): every request, including customer pages, needs a valid Cloudflare Access assertion for host `tentaship.uk`, the production audience and the allowlisted owner emails | `cloudflare/staging-access.mjs`, `worker.mjs`, tests `production-access.test.mjs` |
| Isolated resources plan (new Worker, D1, R2, namespace, custody key, Access app, allowlist secret) | `cloudflare/production-deployment-contract.json`, `scripts/production_wrangler_config.py` (refuses the staging D1 id), `tests/test_production_contract.py` |
| QR codes, share links, PWA | QR origin must equal `https://tentaship.uk` in production mode; share and copy links use the page's own origin; the PWA manifest uses relative URLs (`/discover`), so no change is needed. There are no hard-coded canonical URLs. |
| Cookies | Host-only `__Host-` session cookie (Secure, HttpOnly, SameSite=Strict, no Domain attribute): never shared with tentaship.com or any other host. |
| Free onboarding, no payments, no subscriptions | Unchanged; the production environment does not enable them. |

## Owner actions (each needs your explicit authorisation before I prepare the commands for you to run)
| # | Action | Evidence to return | Rollback |
|---|---|---|---|
| 0 | Confirm `tentaship.uk` is an active zone in the intended Cloudflare account; export its DNS records; check that no record already exists for the apex | Zone ID, status, record export | none (read-only) |
| 1 | Create `tentaship-commerce-db-production` (D1) and `tentaship-commerce-media-production` (R2). Never reuse `tentaship-commerce-db-staging`, `infinicus_db` or `tentaship-production-*` buckets | New resource ids | delete the empty resources |
| 2 | Generate a NEW namespace (32 hex) and NEW MFA custody key (64 hex); store the key only as a Worker secret; write the namespace marker to D1 and R2 | Namespace row and R2 marker present | delete the empty resources |
| 3 | Back up (empty) and apply migrations 0001–0045 to the PRODUCTION D1 only; confirm 45 receipts whose hashes equal the repository | Receipt list | recreate the empty database (no users yet) |
| 4 | Create the production Cloudflare Access application for `tentaship.uk` (owner emails only); note the audience and team domain | AUD and issuer (values stay out of Git) | delete the Access application |
| 5 | Set secrets `TCDC_MFA_CUSTODY` and `TCDC_PRODUCTION_ACCESS_EMAILS`; run `scripts/production_wrangler_config.py <merge-commit> <dir>` with the run-time values; deploy with `workers_dev` and previews off and the custom domain `tentaship.uk` | Deployment id, version id | redeploy the previous version; the Worker is not rolled back past 0036 once MFA factors exist |
| 6 | Verify: unauthenticated request is stopped by Access; an allowlisted owner can sign in; `/api/v1/health` ok; MFA enrolment; one synthetic business and product | Checklist in `docs/TCDC-UAT-05-ACCEPTANCE.md` | remove the custom domain binding (the site disappears; no data leaves) |
| 7 | Final release acceptance, then a SEPARATE authorised change to open public onboarding | — | restore the Access application |

## Not done / not authorised
DNS or TLS changes, resource creation, secrets, deployment, Access policy changes, public registration, paid subscriptions, online payments, any staging-data copy into production.
