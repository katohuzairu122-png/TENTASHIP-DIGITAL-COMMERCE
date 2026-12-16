# PCOM B01 — classification and synthetic local eligibility contract

## Tenant and classification

Use existing `users`, `businesses` and `memberships`; `pcom_profiles.business_id` is a 1:1 opt-in extension. Four dimensions are independent: legal identity (individual, sole proprietor, partnership, company, organization), workspace (personal, microbusiness, business, enterprise), operating model (home, mobile, online, physical, multiple), activity (products, services, mixed, quotations). `country` is a two-uppercase-letter format code; no authoritative country registry is claimed. UG is a UI default only. The merchant's declarations are not verified legal status. No address, identification document, phone number or payment credential is collected here.

The B01 profile endpoint uses the existing merchant session. Owners may enrol/update; managers may read; staff and nonmembers cannot read or change profiles. Existing local merchants are not automatically enrolled. Any existing published catalogue must be withdrawn before enrolment. New enrolled profiles are private by default. B02 must create enrolled profiles atomically during new individual onboarding. The ordinary legacy business-creation route remains intentionally compatible in local-only mode; it is not production-safe default-deny onboarding.

## APIs

- GET /api/v1/businesses/{id}/pcom: owner/manager read, revision 0 for legacy.
- PUT same: owner-only exact fields `legal_identity`, `workspace`, `operating_model`, `activity`, `country`, `expected_revision`. Revision 0 enrols. A workspace-only change keeps reviews; legal identity, country, operating model or activity changes reset reviews/capabilities and atomically withdraw catalogue publication. Unchanged requests rejected. No delete or unenrol endpoint.
- GET /api/v1/platform/pcom/{id}: unrestricted local operator credential only. Auditors/delegated credentials denied.
- PUT same: full boolean replacement of `contact_review`, `identity_review`, `eligibility_review`, `publication`, `orders`, `appointments`, `requests`; plus `expected_revision` and synthetic `reason`. Contact review precedes identity review, which precedes eligibility review. Publication requires all three; order, appointment and other-request capabilities require publication eligibility. All flags are LOCAL SYNTHETIC decisions only. Real identity and legal eligibility are always reported false; payment enabled always false. No provider calls or document verification.
- Revisions are checked under the existing SQLite writer transaction. Append-only `pcom_profile_events` retain per-revision snapshots and actor references; existing identity and institutional audit records are used. Reasons must contain synthetic data only. Operator credential is not a verified human administrator identity.

## Enforcement

Draft catalogue creation/editing remains possible subject to existing licence controls. Publication guard runs within `Catalogue.publish`. Revoking publication withdraws published snapshots in the same transaction and increments catalogue revisions; existing QR, storefront and public image reads no longer resolve withdrawn publications. Regranting publication eligibility never republishes automatically.

Order settings, public availability, submissions, amendments, conversion and initial acceptance check local order eligibility. Product reservations, quotations and table/room bookings use `requests`; appointment mode uses `appointments`. Discovery, settings, submission and initial confirmation/offer paths check the corresponding capability; quote acceptance/counteroffers and reservation conversion are also guarded. Existing accepted order fulfilment, cancellation/rejection and guest tracking are preserved under existing rules. Previously enabled catalogue-specific modes may become effective again after local eligibility is restored and publication is present; B05 should formalize reactivation policy. These capabilities supplement rather than replace existing merchant opt-in, licence and platform guards. Classification by activity is descriptive in B01, not a product/sector policy engine. The existing cash declaration mechanism is not provider settlement.

## UI

The existing `/merchant` workspace has a Participation profile section. The full intended mobile PCOM navigation, separate onboarding UX, private location fields, actual payment preference UI and service scheduling are subsequent batches. No browser certification is claimed. Existing branch labels are merchant-supplied and may be displayed by legacy QR/request flows; B02 must implement explicit private operational location handling before real data use.

## Release and migration

Migration 0022 adds two tables and immutable event triggers. Migrations 0001–0021 are preserved byte-for-byte. Current source requires current schema; the historical PC10 rehearsal script is version-pinned evidence from v0.30.0. Use `PYTHONPATH=. python scripts/pcom_b01_upgrade.py --baseline-dir /path/to/extracted/TCDC-PC-10` for a real 21-to-22 migration rehearsal using the prior source. No automatic production migration, no deployment and no actual identity/payment-provider activation.
