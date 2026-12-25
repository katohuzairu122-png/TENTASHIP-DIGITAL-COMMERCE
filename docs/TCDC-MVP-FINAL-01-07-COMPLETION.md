# TCDC-MVP-FINAL-01–07 — Consolidated MVP completion (provisional, local; nothing deployed)

Status: IMPLEMENTED — VALIDATION PENDING (hosted CI and device acceptance). Production NO-GO. Feature expansion is frozen after this block.

## Existing vs new
| Area | Already existed (reused) | New in this block |
|---|---|---|
| Verification | Publication review/approval (0040/0041) | Admin-only verification badge (`business_verification`, immutable events). Independent of publication; revocation removes the badge on the next page view. |
| Opening hours | — | Owner-edited weekly hours (`business_hours`), shown on the storefront; informational only, never blocks orders. |
| Reporting | — | Public business/product reports (`trust_reports`), rate limited, no reporter identity stored; admin action/dismiss with audit. |
| Disputes | Order/booking tracking credentials | Cases for orders and bookings (`disputes`, append-only `dispute_events`): guest proves ownership with the existing tracking key and gets a one-time case key; merchant reply (owner/manager); customer escalate/close; administrator resolve. In-app only; no external delivery. |
| Receipts | Guest order tracking, finance summary | `GET /api/v1/public/orders/{id}/receipt` from the immutable snapshot; payment shown as `merchant_reported` / `none_recorded`, always `not_independently_verified`; save and share on the order page. |
| Admin | Platform console, publication review centre | Platform overview with measured counts and runtime evidence (database round trip, schema presence, quarantine, pause state; R2 reported `not_measured`), business list with verification, reports, cases, announcements. |
| Announcements | — | Draft/publish/withdraw by audience (all, businesses, customers); merchant notices page; customer banner on Help. |
| Legal and support | — | `/help`: Help and safety centre, platform terms, privacy, business responsibilities, prohibited activities, complaints procedure. ALL DRAFT, flagged on the page; not in force. |
| Free onboarding | 0043 grants | Registration states "Free to get started. No subscription or payment card required." No billing added. |

## Migration and assets
Migration `0046_trust_support.sql` (additive; 0001–0045 untouched; pinned in `docs/IPT-MIGRATION-EXTENSIONS.json`; PostgreSQL counterpart generated). Served assets 31 → 33 (`help.html`, `help.js`). Staging pipeline re-based to 43 → 46 receipts and 33 assets; `RELEASE.pin` source/bundle remain UNSET until a post-merge pins-only change.

## Security notes
Admin routes use the named-MFA institutional scope (`businesses.read` / `pcom.write`); auditors read only. Merchant routes use the existing owner/manager session membership and return 404 for other tenants. Guest case access needs the case key (stored as SHA-256). All user text is normalised and length-bounded; UI renders with `textContent`. Public writes are rate limited per trusted origin. No credentials in URLs.

## Open items for the Owner (not decided here)
1. Legal texts need Owner and qualified professional review before publication; retention periods and data-subject rights are undecided (OD-07).
2. No Tentaship support contact channel is published (stated on the page).
3. Case notifications are in-app only; no email or push delivery.
4. Verification criteria (what documents an administrator checks) are an Owner policy.
5. R2 health is not probed from the Worker; add a binding probe only with Owner approval.
6. Merchant "Needs reply" is derived from case state, not read receipts.
7. fr/ar strings are unreviewed.
8. Production D1 `tentaship-commerce-db-production` (id recorded in the contract) and R2 `tentaship-commerce-media-production` were verified to exist by read-only listing on 2026-12-25 (D1 has 0 tables: unmigrated). Worker, Access, DNS and secrets for `tentaship.uk` remain unverified/unauthorised.

## Production activation checklist (Owner actions; none executed)
1. Confirm `tentaship.uk` zone and Access application (see `docs/TCDC-OFFICIAL-DOMAIN-RUNBOOK.md`).
2. Create production secrets (namespace, allow-list); never in Git.
3. Re-pin the release from the merge commit; Owner reviews the package.
4. Back up and apply migrations 0001–0046 to the empty production D1 in order; verify receipts.
5. Deploy the Worker with the production config; verify health, Access boundary, MFA.
6. Decide public onboarding, legal text publication and support contact before any public launch.
