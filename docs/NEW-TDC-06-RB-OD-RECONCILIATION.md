# NEW-TDC-06 — Release blocker (RB-01–13) and Owner decision (OD-01–08) reconciliation

Date 2026-12-23. Baseline: `main` 79000f7 plus the NEW-TDC-05–07 change set. Dispositions are engineering classifications; **no gate is closed by Owner approval**. Status words: OPEN, PARTIAL (evidence exists, exit criteria not met), EXTERNAL (needs a person, device, provider or authorization outside this checkout).

## Release blockers
| ID | Status | Evidence in this change set | What remains (exit criteria not met) |
|---|---|---|---|
| RB-01 Architecture | PARTIAL | Owner directives: Cloudflare Workers/D1/R2 authoritative; GitHub Actions CI; Supabase/Hetzner excluded; Worker runtime with D1 bindings exercised locally and in hosted CI | Provider account/budget/region, TLS/domain, secret management, observability, staging deployment — EXTERNAL (no deployment authorized) |
| RB-02 Identity | PARTIAL | Email verification + recovery (0035), merchant TOTP MFA + recovery codes (0036), mandatory owner/manager MFA via enrolment-only sessions + DB rollback trigger + custody key ring (0037, R01), recovery timing floor, password change, session revocation; replay fence, rate limits, tenant checks tested | Live email delivery, merchant SSO (deferred by Owner), staff-scope review, independent access review — EXTERNAL |
| RB-03 Customer journeys | PARTIAL | Browser acceptance on Chromium/Firefox/WebKit for attendance, recovery, MFA UI and (R02) the simple item entry → customer menu → negotiation journey at 390 px; 320/390/1024 px overflow checks | Real devices, accessibility (WCAG) review, media moderation/storage policy, physical QR scanning — EXTERNAL |
| RB-04 Order/inventory | PARTIAL | Oversell race, never-negative stock, reconcile-below-holds, tenant isolation tests (commerce-integrity) | Approved stock semantics and sustained load testing — EXTERNAL |
| RB-05 Bookings/quotes | PARTIAL | Native service scheduling, attendance outcomes; capacity-group and mobile modes **deferred and fail closed** (Owner scope decision) | Calendar/holiday policy, notifications; deferred modes must stay excluded from launch |
| RB-06 Finance | OPEN (excluded) | Offline declarations only; no provider | Live payments excluded from MVP; requires separate authorization |
| RB-07 Console/intelligence | PARTIAL | Console and analytics regression tests | Real-device acceptance, support channel |
| RB-08 Industry | OPEN | Presets tested synthetically | Pilot per offered industry — EXTERNAL |
| RB-09 Licensing | OPEN | Strict mode off by default; unassigned local compatibility remains | Approved prices/terms/enforcement policy — Owner (OD-05) |
| RB-10 Institutional | PARTIAL | Named institutional MFA (IPT-04) synthetic; platform audit | Production human identity, audit retention/tamper evidence, runbooks |
| RB-11 Privacy/continuity | OPEN | Offline restore quarantine; recovery challenges and MFA-independent sessions revoked on restore | Legal review, retention, encrypted offsite backup, subject requests — EXTERNAL |
| RB-12 Integrations | OPEN (inactive) | Connectors disabled | Stay inactive unless separately approved |
| RB-13 Certification | OPEN | Local regression, hosted CI, 3-engine browser runs | Independent security assessment, load/soak, staging deploy/rollback, signed Owner decision — EXTERNAL |

## Owner decisions
| ID | Recorded position | State |
|---|---|---|
| OD-01 Stack/repository | Owner directive: Cloudflare Workers/D1/R2 runtime; private GitHub repository; GitHub Actions primary CI | Directed by Owner; formal ratification record not located. The older PostgreSQL proposal in `docs/PC10-OWNER-DECISION-INSTRUMENT.md` is superseded in direction only |
| OD-02 Infrastructure/spend/regions | No provider spend or region approved | PENDING |
| OD-03 MVP and pilot industries | Owner scope: capacity groups and mobile deferred; merchant MFA included; merchant SSO deferred; email verification/recovery included; pilot industries not named | PARTIAL |
| OD-04 Brand/domain | Official Tentaship mark with Commerce wordmark (STAGING-BRAND-01); no production domain | PARTIAL |
| OD-05 Plans/pricing | None approved | PENDING |
| OD-06 Payments/jurisdictions | None; payments excluded | PENDING |
| OD-07 Privacy/retention/support access | None approved | PENDING |
| OD-08 Production release conditions/targets | None approved; no signed release | PENDING |
