# TCDC-16 completion — v0.16.0
Status: core local implementation verified; commercial release not authorized. All five blocks remain partial against production scope.

- 16A: versioned plan registry, licence record, term-derived status and immutable event journal; no real recurring subscription provider.
- 16B: transaction-scoped quota/feature checks on catalogue, industry preset, branch, QR, publication and order/request paths. Provisional limits; incomplete universal enforcement.
- 16C: white-label eligibility recorded only; actual branding suppression and custom domains pending.
- 16D: enterprise eligibility and dedicated-request intent only; no provisioner or isolated dedicated installation.
- 16E: revision-checked issue/renew/suspend/resume/terminate via trusted local CLI, read-only merchant UI and API; no provider billing, automatic renewal or charge.

Evidence: 221 automated tests pass, 15 actual loopback HTTP checks pass, JavaScript syntax pass, 10 inherited migrations unchanged. Initial regression exposed old-schema fixtures calling new licence gate before migration; fixed fixtures with scoped mock only during historical setup. No production gate bypass added. Existing migration count expectations updated to 11. New tests cover concurrent quota, term expiry, renewal, termination, immutable events, permission revocation, feature restriction, grandfathered local tenants, existing order continuity, and migration from v0.15.0. See logs.

Decisions not approved: plan names/quotas, feature tiers, expiry semantics, irreversible termination, counted archived records, legacy local-only access, OS-authorized CLI and read-only continuity. No provider selected, no paid provisioning and no changes to Tentaship Loyalty or Studio. Browser and full security acceptance pending. See README for specific unguarded operations and limitations.
