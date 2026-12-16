# PC-09 — Consolidated release gate register
Candidate v0.29.0 | NO-GO. Supplements the original `BATCH-20-RELEASE-BLOCKERS.md`. These are provisional engineering release dispositions, not institutional approval. No blocker class is declared closed solely by a synthetic test pass.

| Gate | Priority | PC-09 evidence/status | Required next evidence |
|---|---|---|---|
| RB-01 Architecture | P0 | Local stack; PC-01 preflight preserved | Ratified stack, environments, budgets, production runtime, secrets, TLS and observability |
| RB-02 Identity | P0 | Regression, tenant/role rejection, strict request parsing | Real verified email/recovery, approved invitation migration, MFA/SSO and independent access review |
| RB-03 Customer | P0 | HTTP/storefront and escaped markup; browser blocked | Authorized desktop/mobile browser and accessibility journeys, media storage/moderation, physical QR |
| RB-04 Inventory/order | P0 | 24 orders against 12 units, exact expected stock/receipt outcomes | Approved stock semantics and broader sustained concurrent acceptance/compensation tests, expiry jobs and staff scope |
| RB-05 Bookings/quotes | P1 | Inherited smoke/regression passed | Calendar, holidays, rescheduling, notification/capacity gaps resolved or excluded |
| RB-06 Finance | Conditional P0 | Zero finance events in benchmark; no live provider | Actual authorized payment/settlement/refund, tax and fulfilment controls, or explicitly exclude live finance |
| RB-07 Console/intelligence | P1 | Static shell/HTTP passed; no rendered browser test | Browser, support and notifications, analytics verification on representative data |
| RB-08 Industry | P1 | Synthetic industry smoke passed | Approved pilot industry acceptance; specialized gaps resolved or explicitly excluded |
| RB-09 Licensing | P0 | Inherited controls tested; compatibility mode remains | Approved strict policy, scope, pricing, terms, billing and entitlement review |
| RB-10 Institutional | P0 | Operator/auditor role boundary and protected responses | Human admin authentication, MFA, tamper-evident audit and operational runbooks |
| RB-11 Privacy/recovery | P0 | Local recovery, six regional dictionaries | Legal review, subject requests/retention, encrypted offsite/media recovery, full credential invalidation and measured RPO/RTO |
| RB-12 Integrations | Conditional P0 | Inherited local API/rehearsal tests passed | Real verified delivery/DNS/adapter contracts and independent security approval, or keep inactive |
| RB-13 Release | P0 | 346 tests + 23 scripts, local benchmark; browser blocked | Real browser, independent security assessment, production-like load/soak, authorized staging/rollback and signed owner release |

## PC-10 sequencing and stop conditions

1. Record explicit OD01–OD08 decisions, approved pilot features and disabled modes; do not infer approval from development instructions.
2. Close all general P0 and enabled-feature conditional P0 blockers; close or explicitly exclude P1 gaps with owner ratification.
3. Obtain authorized browser/device and independent security evidence. The current environment's browser policy is a blocker; no bypass.
4. Rehearse only an approved isolated staging deployment with synthetic data; verify migration manifest, restore/rollback, monitoring and acceptance targets.
5. Record signed institutional go/no-go with evidence. Keep production disabled if any applicable gate remains open.
