# PCOM-B01 completion — v0.31.0

Date: 2026-12-16. Baseline: v0.30.0. Result: local implementation verified; production NO-GO.

- PCOM-01: registered selected 20 architecture directions, design manifest, governing contract and project guide. No signed institutional ratification or reserved owner approvals inferred.
- PCOM-02: added owner-controlled opt-in independent classifications, manager read, tenant boundary, optimistic revisions, merchant participation settings UI.
- PCOM-03: added synthetic operator-controlled graduated reviews and independent publication, order, appointment and other-request gates. Payment flag remains false. Existing domain guards preserved. Revocation withdraws catalogue publication and blocks new gated actions while preserving accepted transaction history and permitted continuity.

## Evidence

- `pcom-b01-final-tests.txt`: 365/365 passed (354 inherited + 11 new); 69.414 seconds. Initial run had a stale historical count and pre-PCOM QR fixture calling modern publication code against an old schema; both fixture-only issues corrected. Initial run retained separately.
- `pcom-b01-new-tests.txt`: 11/11 new tests passed.
- `pcom-b01-http.txt`: 26/26 actual loopback HTTP checks passed.
- `pcom-b01-upgrade.txt`: 8 checks passed on historical v0.30.0 data seeded by actual earlier code; 63 inherited tables, 41 rows preserved, repeat and failure rollback verified.
- `pcom-b01-migrations.txt`: 21 inherited migrations byte-identical; 0022 appended.
- `pcom-b01-js.txt`: 13 JavaScript syntax checks passed; `pcom-b01-static.txt`: 12 static interfaces and six regional dictionaries checked. `pcom-b01-browser.txt`: browser navigation blocked by administrator policy. Browser acceptance NOT passed.

## Limitations / remaining decisions

Opt-in legacy compatibility is local only; ordinary business creation still uses the legacy path. B02 must provide atomic private personal onboarding, identity/contact and private location handling. No real identity, government licence, phone, payment or provider verification exists. Country code validation is format-only; activity classification is descriptive. Reactivating a previously configured mode may restore its eligibility after operator regrant; no automatic catalogue republication. Existing merchant-supplied public branch labels remain a privacy risk if real addresses are used. B03–B08, all applicable inherited release blockers, and reserved OD approvals remain outstanding. The current merchant classification section is not the intended full personal mobile dashboard. SQLite local implementation only; production PostgreSQL port remains incomplete. No existing Tentaship systems, real customer data, expenditures, live payments or external integrations changed.

Next: PCOM-B02 (PCOM-04–06), v0.32.0, against this candidate. Preserve 22 migrations and revalidate inherited commercial authority.
