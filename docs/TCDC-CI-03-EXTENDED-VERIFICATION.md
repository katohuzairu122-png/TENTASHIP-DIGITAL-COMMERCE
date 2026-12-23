> **Standby only (2026-12-23):** run this CircleCI verification only when GitHub Actions is unavailable or materially restricted. It is not a release criterion. See `docs/ADR-CI-POLICY-02.md`.

# TCDC-CI-03 — Extended CircleCI verification

Scope: manual supplemental verification of the existing private Commerce repository.
Baseline: federation PR #61, commit ef437fe62732b454d755b316257b426415b6c26f; pipeline #3 passed Python regression. Existing merge/release gates remain authoritative.

## Manual run

Use the existing CircleCI project TENTASHIP DIGITAL COMMERCE V.01 and tentaship-supplemental pipeline definition. Select the same configuration and checkout branch. Set run_supplemental_ci=true for the unchanged Python regression and run_commerce_extended=true for the new native and browser jobs. Both parameters default false. No contexts, deployment or live secrets.

Native job: source guard, staging migration reconciliation tests, every checked-in Cloudflare rehearsal .test.mjs (including atomic compatibility, D1 transactions, native Worker, private R2, recovery and Access security). Browser job: pinned Python and Playwright dependencies, installed Chromium, five existing local synthetic browser flows, browser-enabled D1 order inbox and tracking; branch-specific attendance browser suite when present. Native/browser success is not independent security review or restricted staging acceptance.

The job uses the existing Python 3.13/3.11 images, the current official Node 22 Linux binary checked against its published checksum, and the existing Miniflare/esbuild pins. Browser suites continue to collect failure evidence and fail the job if any suite fails. Node 22 patch release is resolved at run time and logged; transitive dependencies retain the existing npm resolution strategy. No attempt to skip failing assertions.

## Acceptance and rollback

Confirm both jobs succeed on an exact intended commit; record evidence in PR #61. Do not merge the federation PR until required checks and owner-controlled merge gates are satisfied. PR #59 (UI consolidation) and #60 (attendance, stacked on its own feature base) remain unmerged and must be validated separately; do not overwrite or recreate their code. Rollback: revert this CI-only commit or set run_commerce_extended=false. Existing supplemental regression workflow, Azure config and GitHub workflows remain unchanged. No shared database migrations, live R2 calls or deploys.
