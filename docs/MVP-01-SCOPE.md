# MVP-01 — Scope (first launchable MVP, controlled staging)

Status: provisional engineering scope. **Not Owner-approved commercial scope.** Production NO-GO. Runtime: Cloudflare Workers + D1 (+ R2 media), existing bindings only. Migrations 0001–0034 unchanged; no migration added by MVP-01.

## Classification legend
LC = launch-critical · LS = launch-supporting · PM = post-MVP · EXT = external dependency · OWN = Owner authorization required.

## Capability baseline (verified in repository at MVP-01 start, then extended)
| Area | State | Class |
|---|---|---|
| Registration, login, logout | Implemented (Worker-native) | LC |
| Authenticated password change + sign out everywhere | **Added in MVP-01** (`/api/v1/auth/password`, `/auth/sessions/revoke-all`; atomic, rate-limited, UI in profile list) | LC |
| Self-service account recovery / email verification | Implemented in NEW-TDC-04 behind a disabled-by-default delivery abstraction; live delivery needs a provider | EXT + OWN (blocks public launch, not controlled staging) |
| Personal-workspace onboarding, profiles, locations | Implemented | LC |
| Catalogue, products/services, variants, media (R2), design | Implemented | LC |
| Inventory, holds, reconciliation, low-stock | Implemented | LC |
| Storefront, QR, discovery (opt-in), permanent aliases | Implemented | LC |
| Order submit → accept → fulfil → cancel (guest while submitted) | Implemented; integrated journey test added | LC |
| Cash checkout / delivery fee / failed-delivery handling | Implemented | LS |
| Quotation request → offer → accept → order conversion | Implemented | LC |
| Service schedule, booking, confirm, cancel, reschedule, walk-ins | Implemented in TCDC-68 (native) | LC |
| Attendance + analytics | Implemented (0034) | LS |
| Offline financial records and summaries | Implemented (declarations only, never funds movement) | LC |
| Institutional administration, named MFA, governance | Implemented | LC |
| Audit trail, backup/recovery rehearsal | Implemented (local rehearsal only) | LC |
| English UI | Complete for the personal workspace and guest request pages | LC |
| fr/ar | Provisional, unreviewed | PM |
| Mobile (travel-to-customer) services | **Disabled**: rejected server-side (409), hidden in UI | PM |
| Cross-resource capacity groups for service rules | Fail closed natively | PM |
| Live payments, provider settlement, tax invoices | Not enabled | OWN (OD-06) |
| Production deployment, domains, DNS | Not authorized | OWN (OD-01/02/04/08) |

## Out of scope (safely disabled)
Live payments, email/SMS/push delivery, external integrations (Loyalty, Studio, POS, webhooks), mobile services, data-subject export/erasure, native-speaker-reviewed fr/ar, WCAG/real-device certification.
