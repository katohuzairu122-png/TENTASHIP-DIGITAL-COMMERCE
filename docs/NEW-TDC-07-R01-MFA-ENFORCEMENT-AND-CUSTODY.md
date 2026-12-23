# NEW-TDC-07-R01 — Mandatory merchant MFA, rollback protection and custody-key rotation

Provisional local baseline (migration 0037). Not deployed anywhere; no remote migration or live key operation occurred.

## 1. Mandatory MFA for owners and managers (no lockout)
- `merchant_mfa_policy` (singleton, `enforce_privileged` default **1**). When on, a password login by an account that holds an owner/manager membership and **no confirmed factor** receives only an *enrolment-only* session (15 min, table `merchant_mfa_enrol_sessions`, response `scope: mfa_enrolment_only`).
- Enrolment sessions live in a separate table, so every business, catalogue, order, finance and platform authorization path (which read `sessions`) rejects them by construction. They can only call account status, `mfa/start` and `mfa/confirm`.
- `mfa/confirm` exchanges the enrolment session for a **full** session atomically with the factor confirmation (proof → session → enrolment row deleted) and returns the recovery codes once. Every dependent statement is gated on a batch-unique `merchant_mfa_events` witness so concurrent confirms cannot replace codes or mint extra sessions (a pre-existing NEW-TDC-05 race found and fixed here).
- Staff, and users with no membership, are unaffected. A user who becomes owner/manager while holding a full session is held to enrolment at next login (full sessions live ≤ 1 h). Disabling MFA revokes **all** the account's sessions; the next login returns to enrolment-only.
- Operator policy toggle exists only in SQL/CLI; there is no merchant or HTTP path to switch it off.

## 2. Rollback compatibility
- Trigger `sessions_require_mfa_proof` aborts any `INSERT INTO sessions` for an account with a confirmed factor unless a one-time proof row (`merchant_mfa_login_proofs`) for that exact token exists. A Worker rolled back to a pre-0037 build therefore **cannot** mint a session for an established factor holder (tested: `mfa-enforcement`, `upgrade-0036-0037`).
- Residual limit: a pre-0037 Worker can still sign in an owner/manager who has **not yet enrolled** (it does not know the policy). Do not roll the Worker back past 0037 once owners are expected to enrol; do not roll back past 0036 while any factor exists.
- Old sessions in the database are untouched by the upgrade.

## 3. Custody keys: versioning, rotation, recovery
- Seed blob byte 0 = key version. Version 1 is the existing `TCDC_MFA_CUSTODY`. Optional secrets add a rotated key (`TCDC_MERCHANT_MFA_KEY` + `_VERSION`, 2–255) and a previous key for the rewrap window (`TCDC_MERCHANT_MFA_KEY_PREVIOUS` + `_PREVIOUS_VERSION`). The ring rejects duplicate versions/material and malformed keys; behaviour with no optional secrets is unchanged.
- Procedure (offline operator library `mfa-custody-d1.mjs`; no HTTP route): `custodyStatus` (counts per key version, no key output) → add new key as active and keep the old as previous → `rewrapFactors` in bounded batches (open with old key, reseal with new, AAD unchanged, `custody_rewrap` event) → verify `custodyStatus` shows only the new version → remove the previous key.
- Lost key: affected factors cannot be opened; `sqlForFactorReset` deletes the factor, its recovery codes and the user's sessions and records a `factor_reset` event, after which the owner re-enrols through the enrolment-only session. Password recovery never bypasses MFA.
- Limits: the staging installer's `expectedBindings` list is strict; adding the optional secrets needs an Owner-authorized installer update. No live rotation has been performed. Key escrow/KMS is not designed.
