# TCDC-68A–H — Audit, native completion and outstanding-development register

Branch `claude/blissful-meitner-x4hxcw`. Production NO-GO. No deployment, remote migration, provider activation or Owner approval is implied.

## 68A — Audit of merged work
| Item | Finding |
|---|---|
| PR #60 → main, merge `8cc2581d` (2026-12-21T13:32:24Z) | Contains attendance (0034), R02G/R02H, corrective `b8df64d`; all 11 hosted checks green on `b8df64d` per GitHub at the time. |
| `b8df64d` | Corrective user commit restoring cross-browser attendance and localized JS acceptance; retained unchanged. |
| Correction on record | Hosted GitHub runs on `2407ca2` did execute later with real step failures; only the earliest runs never started (no runner). |
| CircleCI TCDC-CI-03 (SHA `85f371a`) | Reported by the Owner; not independently re-verified here. |
| Gap found | The Worker had no `/pcom/services/*` routes and the generic booking guard excluded every PCOM tenant, so personal workspaces could not take appointments natively. |

## 68B/C — Native service scheduling (implemented)
`cloudflare/rehearsal/service-schedule-d1.mjs` + routes in `application-core-d1.mjs`, using existing migration 0026 tables (no new migration).
Service rule (IANA timezone, duration, buffers, local weekly windows, closed dates; revision-checked, witness-gated audit), guest booking against the published service, confirmation writing an immutable allocation, cancellation freeing the slot, owner-approved rescheduling (old allocation retained), anonymous walk-in queue. DST transitions within ±2 h fail closed. `mobile` mode is rejected (409 `service_mode_restricted`) because private-destination custody is not implemented natively.

## 68D — Localization (implemented, unreviewed)
`TCDC_I18N.tr/trc/errorText` with `tcdc/static/i18n-messages.js` (300 UI messages, 80 server error codes, 19 state words; en/fr/ar). Wrapped: `pcom-identity.js` (273 literals) and `requests.js` (24). Merchant/guest data is never translated. `scripts/i18n_coverage.py` reports wrapped-vs-catalogue coverage. **Translations are machine-drafted and have not been reviewed by native speakers.**

## 68E — Translation reporting
Design only: `docs/TCDC-68E-TRANSLATION-REPORTING-DESIGN.md`. No migration file created or executed. **Owner approval pending.**

## Outstanding-development register
| ID | Item | State |
|---|---|---|
| O-1 | Cross-resource (capacity-group) scheduling for native service rules | Fail closed; not implemented |
| O-2 | Mobile service private-destination custody natively | Rejected at rule PUT; not implemented |
| O-3 | Guest-initiated cancellation of confirmed bookings | Policy undecided |
| O-4 | Localization of server-rendered storefront chrome, `commerce.js` and advanced/institutional consoles (`merchant.js`, `orders.js`, `finance.js`, `operations.js`, `governance.js`, `platform.js`, discovery) | Not done; scope decision needed |
| O-5 | Native-speaker review of fr/ar | Not done |
| O-6 | Translation-reporting migration | Awaiting Owner approval |
| O-7 | Real-device/WCAG acceptance; service-schedule form browser walk-through with a seeded service | Not done |
| O-8 | Hosted CI result on this branch | See PR |
| O-9 | RB-01–13, OD-01–08, production release | Open (unchanged) |
