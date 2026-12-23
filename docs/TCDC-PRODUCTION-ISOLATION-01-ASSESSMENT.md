# TCDC-PRODUCTION-ISOLATION-01 — Read-only infrastructure isolation assessment (2026-12-23)

Method: read-only connector listings (Workers, D1, R2, KV) in both visible accounts, Owner-supplied wrangler/dashboard output, and repository inspection. No change was made. **Verdict: staging isolation VERIFIED at binding level; production isolation NOT READY — no Commerce production resources exist, and DNS, billing/usage alerts and account-level controls could not be read.**

## Inventory seen (names only)
| Account | Workers | D1 | R2 | KV |
|---|---|---|---|---|
| INFINICUS LLC (`b0ca…edb`) | infinicus-ci-gateway, **tentaship-commerce-staging**, infinicus-voice, infinicus-voice-serviceifcloudflareasks | **tentaship-commerce-db-staging**, infinicus-voice-auth, infinicus_db | **tentaship-commerce-media-staging** | INFINICUS_PREVIEW_WAITLIST, INFINICUS_WAITLIST, INFINICUS_PREVIEW_USERS, INFINICUS_USERS |
| Katohuzairu122@gmail.com's Account (`cf20…3fc`) | echo-grid-feedback (api/web/cashier, plus -staging) | infinicus_db | echo-grid-feedback-uploads(-staging), tentaship-production-media, tentaship-production-verification-evidence, tentaship-staging-media, tentaship-staging-verification-evidence | CACHE, CACHE_STAGING, infinicus_users, INFINICUS_WAITLIST |
Access applications (INFINICUS LLC): INFINICUS CI Gateway (MCP), Tentaship Commerce Restricted Staging, two infinicus-security-preview Pages applications. I cannot attribute Loyalty, Studio, Decision Intelligence, ACG or Project Zero to specific resources from names alone; the `tentaship-production-*` buckets look like another Tentaship product's storage but that is unverified.

## The ten requirements
| # | Requirement | Status | Evidence / gap |
|---|---|---|---|
| 1 | Audit shared dependencies | PARTIAL | Workers/D1/R2/KV listed for two accounts. Not visible (403 or not exposed): Pages projects, Queues, Durable Objects, DNS zones/records, API tokens, member roles, billing. |
| 2 | Independent production and staging Commerce Workers | **GAP** | Only `tentaship-commerce-staging` exists. No Commerce production Worker. |
| 3 | Dedicated D1/R2/credentials | STAGING VERIFIED / PROD NONE | Live version `fb88fb58` binds only D1 `124c227f-…`, R2 `tentaship-commerce-media-staging`, ASSETS; no KV, no service binding, no other-product resource. Two Commerce secrets, Worker-scoped. No production D1/R2/secrets yet. Caution: account names overlap (two `infinicus_db` D1 and two `INFINICUS_WAITLIST` KV in different accounts; `tentaship-production-*` R2 in the other account). Commerce production must use unmistakably Commerce-named, new resources and must not reuse these. |
| 4 | Product DNS and Access | STAGING VERIFIED / DNS UNVERIFIED | Dedicated Access app and single Allow policy; no bypass/service-auth; custom domain only; workers.dev and preview disabled. Zone/DNS read blocked, so which account owns the `tentaship.com` zone is unverified. The Access team domain (`infinicus-security-preview-pages…`) is shared by all INFINICUS Access apps. |
| 5 | Protect other products from deployment changes | PARTIAL | Repository: the custody installer and config generator hard-pin account, Worker, D1 and R2; no GitHub workflow holds Cloudflare credentials (checked: none). Residual: an account-wide Workers/D1 token could alter any Worker or D1 in INFINICUS LLC, and the current read connector sees other products' resource lists. |
| 6 | Usage monitoring, billing alerts, consumption bounds | UNVERIFIED | Not readable. Worker observability is off; no cron. IPT-03F counters cover the Python rehearsal only, not the Worker. Cloudflare has no hard spend cap. Owner action: configure billing/usage notifications and budgets in the dashboard. |
| 7 | Independent deployment, shutdown, backup, recovery | PREPARED (staging) | Per-Worker deploys; shutdown by detaching the custom domain or removing the Access allow rule (non-destructive); D1 export and Time Travel procedure written (FINAL-01A/B), **no restore drill performed**. Nothing exists for production. |
| 8 | Commerce failure cannot modify another product's DB or deployment | VERIFIED at binding level | The Worker holds bindings only to its own D1/R2; a runtime fault cannot reach other databases without a binding. Not protected against a leaked account-wide API token (see 5). |
| 9 | Preserve tentaship.com as the central brand gateway | OWNER DECISION | Staging already uses `commerce-staging.tentaship.com`. A production hostname/path scheme is undecided; no DNS change proposed. |
| 10 | Remaining shared risks | below |

## Remaining account-level shared risks
1. Four products' Workers, D1, KV and Access apps share the INFINICUS LLC account: token scope, member roles and billing are shared; one mis-scoped token spans products.
2. Shared Access team domain/identity providers and two Pages wildcard Access applications.
3. The same Cloudflare user administers both accounts; duplicate resource names across accounts invite wrong-target operations.
4. No usage/billing alerts or budgets verified; the connector's account-wide read access to other products should be narrowed when not needed.
5. Commerce has no production Worker, D1, R2, secrets, hostname, backup or recovery drill; production deployment is therefore impossible by design today.
6. D1 Time Travel retention depends on the plan (verify), and restore is Owner-executed.
7. Authentication for the Owner's dashboard/CLI (MFA, SSO) was not audited.

## Recommended before any production authorization (all need Owner decisions; none done)
Create a dedicated Cloudflare account or at least Commerce-only resources with unmistakable names; per-resource API tokens with no cross-product scope; separate production Access application and hostname plan under tentaship.com (decision); billing alerts and a monthly budget; written shutdown and restore drill on staging first; remove the connector's cross-product read when idle.
