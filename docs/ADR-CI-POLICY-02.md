# ADR-CI-POLICY-02 — GitHub Actions primary; CircleCI and Azure standby

Status: Owner directive 2026-12-23 (supersedes the CI role in ADR-CI-FEDERATION-01). Date: 2026-12-23.

## Decision
| Infrastructure | Role |
|---|---|
| GitHub | Authoritative source repository |
| GitHub Actions | Primary and authoritative CI/CD verification |
| Cloudflare Workers / D1 / R2 | Authoritative application runtime, operational database, object storage |
| CircleCI | Standby CI fallback (inactive) |
| Azure DevOps | Standby CI fallback (inactive) |
| Supabase, Hetzner | Excluded |

## Policy
1. Normal development is verified by GitHub Actions only.
2. `.circleci/config.yml` and `azure-pipelines.yml` are preserved unchanged in behaviour. CircleCI runs only when a pipeline parameter is set true (both default false); Azure has `trigger: none`, `pr: none` and a Manual-reason condition. Neither starts automatically.
3. Standby pipelines are used only when GitHub Actions is unavailable or materially restricted, and the use is recorded with the exact commit.
4. CircleCI and Azure results are not part of MVP release criteria and are not release blockers. Absence of a standby run is not a defect.
5. Migration, deployment, security and Owner-authorization gates are unchanged. A passing pipeline of any kind is never release approval.
6. Production architecture remains Cloudflare Workers, D1 and R2.

## Changes made
Header comments marking the two standby configurations; superseded notes on `ADR-CI-FEDERATION-01.md` and `TCDC-CI-03-EXTENDED-VERIFICATION.md`; `CLAUDE.md`; `docs/NEW-TDC-01-RECONCILIATION.md` (reconciliation against merged `main`); `docs/BATCH-20-RELEASE-BLOCKERS.md` note. No workflow, test, migration or application code changed.
