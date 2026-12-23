# NEW-TDC-01 — Source and architecture reconciliation

Verified at start: repository `katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE`, branch `claude/blissful-meitner-x4hxcw`, head `18ea94d`, PR #65 open draft, mergeable clean, 11/11 hosted GitHub Actions checks success. Main is `e24b66e` (PR #60 merge `8cc2581d` and corrective `b8df64d` are ancestors).

## Authoritative baseline
Runtime: Cloudflare Workers + D1 (+ R2 media). 34 SQLite migrations (27 historical pins + 0028–0034 in `docs/IPT-MIGRATION-EXTENSIONS.json`), 34 PostgreSQL counterparts. Python/SQLite/WSGI is the provisional reference and local rehearsal runtime. Completion reports reconciled: `docs/TCDC-68-AUDIT-AND-REGISTER.md`, `docs/MVP-01-*.md`.

## Source scan
No TODO/FIXME/stub/"not implemented" markers in `cloudflare/` or `tcdc/` source (grep, tests and HTML `placeholder=` excluded). Remaining incompleteness is explicit and fail-closed, listed below.

## Python reference vs Worker-native
| Capability | Python reference | Worker-native | Gap |
|---|---|---|---|
| Registration/login/logout | yes | yes | — |
| Password change, revoke-all | yes | yes (MVP-01) | — |
| Verification/recovery | OS-operator challenges (0015) | **none until NEW-TDC-04** | closed by NEW-TDC-04 |
| Service rules, booking, reschedule, walk-ins | `pcom_services.py` | yes (TCDC-68) | — |
| Mobile service + private destination custody | yes (0033) | rejected (fail closed) | open (needs custody design, not enabled) |
| Shared capacity groups for service rules | n/a for services | fail closed | open (see register) |
| Generic weighted capacity (non-PCOM) | yes | yes | — |

## Gaps classified
| ID | Item | Status after NEW-TDC |
|---|---|---|
| G-1 | Email verification, forgot/reset password | Implemented in NEW-TDC-04; external delivery inactive |
| G-2 | Service concurrency/idempotency evidence | Test added and passing (NEW-TDC-02) |
| G-3 | Oversell, negative stock, hold/reconcile, immutability, tenant isolation evidence | Tests added and passing (NEW-TDC-03) |
| G-4 | Capacity-group scheduling for service rules | Not enabled: group semantics include historical weight revisions; unsafe to approximate. Remains fail closed. |
| G-5 | Mobile service mode | Not enabled: private destination custody not implemented natively. Remains rejected server-side and hidden in UI. |
| G-6 | Real email provider, WCAG/real-device, fr/ar review, payments, staging/prod | External / Owner authorization (unchanged) |

Per the directive, restricted capabilities (G-4, G-5) stay disabled until implemented and acceptance-tested.

## Reconciliation against merged main (2026-12-23)
- PR #65 merged into `main` as `24b5b15` (Owner-merged). The merged tree is byte-identical to the reported head `079e439` (`git diff 079e439 origin/main` is empty). The completion report's "draft" status is outdated.
- Migrations on `main`: 35 (0001–0034 unchanged, 0035 pinned); PostgreSQL counterparts 35; localized messages 324.
- Reported evidence at `079e439` (not re-run on the merge commit by this reconciliation except where listed in the policy report): pytest 514/514, Worker/D1 83 pass of 85 (2 environment-gated skips), DOM contract 31/31, recovery browser 19/19 on three engines, hosted GitHub Actions 11/11.
- CI role: see `docs/ADR-CI-POLICY-02.md`. CircleCI and Azure are standby and not release criteria.
- Open (unchanged): Python–Worker line-level audit, capacity-group and mobile service decisions, live email activation, recovery timing side channel, merchant MFA/SSO scope, staging migration 0035, real-device/WCAG/native-review/penetration testing, rotation of the exposed staging credential, RB-01–13. NEW-TDC-05–07 are proposals pending Owner authorization.
