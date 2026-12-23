> **Superseded in part (2026-12-23):** CircleCI and Azure DevOps are standby fallbacks only, not release criteria. See `docs/ADR-CI-POLICY-02.md`. The manual-only configuration below is preserved.

# TCDC-CI-FEDERATION-01 — supplemental CI pilot

Owner directive 2026-12-20: connect the four current GitHub repositories to CircleCI and Azure DevOps without moving source code. GitHub remains authoritative. This repository has an independent project, pipeline configuration, test stack and release governance.

| Provider | Scope |
| --- | --- |
| CircleCI | Python 3.13 source guard, pinned Python dependencies, regression, portable infrastructure and synthetic pilot |
| Azure Pipelines | Node 22 and Python 3.13, source guard, migration reconciliation test, isolated Miniflare D1 contract suite |
| GitHub Actions | Existing authoritative complete CI and release controls, unchanged |

Both pilots are manual only. For CircleCI select this repository for configuration and checkout, point to .circleci/config.yml on the pilot branch, remove any automated trigger, and explicitly set the boolean run_supplemental_ci=true for the pilot. For Azure use an existing YAML file /azure-pipelines.yml on the pilot branch, with a private project, no UI trigger overrides, and manually run. Both jobs verify provider source SHA matches checked-out HEAD. Only hosted disposable runners and synthetic data; no shared contexts, variable groups, live credentials, deployments, production migrations, paid upgrades or future-repository access. No other project may share this repository's secrets or data.

Record exact SHA, pass/fail results, links, credit use, failed-test propagation and no automatic trigger. Keep supplemental checks advisory until Owner review and hosted validation. No source relocation, formal acceptance, production readiness, feature enablement, or change to any existing release gate is implied.

Status: configuration prepared for review; hosted provider verification and measured usage pending.
