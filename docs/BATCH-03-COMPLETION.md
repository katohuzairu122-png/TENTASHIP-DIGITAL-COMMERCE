# TCDC-03 — Completion evidence v0.3.0

Status: local implementation verified, scope partial. 16 December 2026. Extends Batch 02 without modifying its package or any live Tentaship system.

- 03A: registration, login, logout, current user, hashed passwords/session tokens, expiry and local throttling; partial (verification, recovery, password change, UI pending).
- 03B: atomic tenant creation and owner membership, authenticated business listing; partial (wizard, merchant verification and full profile lifecycle pending).
- 03C: per-request tenant membership enforcement, protected roles, cross-tenant negative tests and composite FK; local verified for implemented routes. Production isolation review pending.
- 03D: branch create/list, IANA timezone and staff branch scope; partial (address, update/archive and richer location details pending).
- 03E: owner/manager/staff role enforcement, assignment/revocation and transactional audit; partial (invitation acceptance, expanded permission catalogue, owner succession and staff UI pending).

Commands: python -m unittest discover -s tests -v (39/39 passed, including 19 inherited); see batch03-tests.txt. Local HTTP smoke results in batch03-http.txt. Verify archive integrity separately. No hosted CI, browser test, production migration, cloud provisioning, repository mutation or paid activity. No changes to existing Loyalty/Studio. Next planned Batch 04 catalogue engine; preserve all open gaps and owner decisions.
