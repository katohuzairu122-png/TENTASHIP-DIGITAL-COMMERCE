# TCDC-CI-03 — Extended CircleCI verification

Scope: manual supplemental verification of the existing private Commerce repository.
Baseline: federation PR #61, commit ef437fe62732b454d755b316257b426415b6c26f; pipeline #3 passed Python regression. Existing merge/release gates remain authoritative.

## Manual run

Use the existing CircleCI project TENTASHIP DIGITAL COMMERCE V.01 and tentaship-supplemental pipeline definition. Select the same configuration and checkout branch. Set run_supplemental_ci=true for the unchanged Python regression and run_commerce_extended=true for the new native and browser jobs. Both parameters default false. No contexts, deployment or live secrets.

Native job: source guard, staging migration reconciliation tests, every checked-in Cloudflare rehearsal .test.mjs (including atomic compatibility, D1 transactions, native Worker, private R2, recovery and Access security). Browser job: pinned Python and Playwright dependencies, installed Chromium, five existing local synthetic browser flows, browser-enabled D1 order inbox and tracking; branch-specific attendance browser suite when present. Native/browser success is not independent security review or restricted staging acceptance.

The job uses the existing Python 3.13/3.11 images, the current official Node 22 Linux binary checked against its published checksum, and the existing Miniflare/esbuild pins. Browser suites continue to collect failure evidence and fail the job if any suite fails. Node 22 patch release is resolved at run time and logged; transitive dependencies retain the existing npm resolution strategy. No attempt to skip failing assertions.

## Acceptance and rollback

Confirm both jobs succeed on an exact intended commit; record evidence in PR #61. Do not merge the federation PR until required checks and owner-controlled merge gates are satisfied. PR #59 (UI consolidation) and #60 (attendance, stacked on its own feature base) remain unmerged and must be validated separately; do not overwrite or recreate their code. Rollback: revert this CI-only commit or set run_commerce_extended=false. Existing supplemental regression workflow, Azure config and GitHub workflows remain unchanged. No shared database migrations, live R2 calls or deploys.

## Integrated application validation candidate

This isolated branch combines exact PR #60 head 2407ca274fbfe5a5c0296622c2d1aa97b007a94e (which already contains PR #59 head) with federation commit 60e38b6664a9af4d8a39d1e4a0e31076159b2481. Both parent histories are retained; neither original PR, main, nor staging is changed. Include the additional QR dependencies and Chromium/Firefox/WebKit attendance matrix present in the candidate's existing GitHub workflows. Run with the same manual flags. Engine evidence is isolated in disposable directories. Any failures remain unresolved until repaired and retested.

## Cross-browser defect reconciliation

Pipeline #5 verified the native and Python jobs but failed the browser job at the WebKit Escape-dismissal assertion (Chromium and Firefox attendance completed). Explicit Escape/cancel handling and deterministic forward/reverse Tab focus traversal preserve the in-flight submission lock. The browser acceptance now checks both Escape and Cancel without recording attendance, focus restoration and keyboard wrap. Child-process failure logs omit the command arguments. Hosted revalidation is required on the repaired SHA.
