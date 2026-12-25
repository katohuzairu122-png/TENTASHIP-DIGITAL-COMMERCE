# Official domain readiness — tentaship.com (UAT-04B, runbook only)

Nothing here has been executed. No DNS, route, Access or Worker change is authorised until the Owner approves each phase in writing. Never attach the public domain to the staging Worker/D1/R2 or reuse other products' resources.

## Principles
1. Separate production resources: new Worker, D1 database, R2 bucket, KV/namespace, secrets, Access applications. Staging keeps its own.
2. Preserve existing tentaship.com records (loyalty/studio/mail). Change only the exact new hostname records; export the zone first.
3. Hostnames proposed (Owner to confirm): `commerce.tentaship.com` (storefront/merchant), `platform.commerce.tentaship.com` or path-protected institutional console behind Access.
4. Production NO-GO gates stay open (RB/OD register) until closed with evidence.

## Phases
| # | Phase | Owner action | Evidence | Rollback |
|---|---|---|---|---|
| 0 | Pre-flight | Approve hostnames; confirm zone and plan | Zone export, current DNS list | none needed |
| 1 | Production resources | Create prod D1/R2/KV, secrets (MFA custody, namespace) | Resource IDs recorded outside Git | delete empty resources |
| 2 | Migrations | Back up, apply 0001–0044 to the PRODUCTION D1 only | Receipts table lists 44 | restore from backup before any user data |
| 3 | Worker deploy (no route) | Deploy with workers.dev/preview disabled | Health/readiness checks | redeploy previous version (never below 0036 once MFA factors exist) |
| 4 | Access | Create Access apps for merchant console/platform; keep customer paths public by design | Policy export | remove app |
| 5 | DNS + route | Add proxied record for the new hostname; attach route | `dig`, HTTPS check, HSTS | delete record and route (TTL ≤ 300 s beforehand) |
| 6 | Email | Add provider SPF/DKIM/DMARC only after provider approval | DNS check, test message | remove records |
| 7 | Acceptance | Synthetic merchant+customer journey, device checks | Report | revert phase 5 |

## Preconditions
Hosted CI green; staging acceptance by Owner on physical devices; privacy/legal copy approved; backup/restore rehearsal; monitoring and budget alerts; OD-01–08 decisions recorded.
