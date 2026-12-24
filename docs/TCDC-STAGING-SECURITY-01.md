# TCDC-STAGING-SECURITY-01 — Synthetic merchant password rotation (owner-run)

Status: PREPARED, NOT EXECUTED. No credential, database or infrastructure change was made by the agent. Production NO-GO.
The target account's email and immutable id are deliberately NOT committed: the Owner supplies them at run time (they were given to the Owner in chat; the tool accepts only `@example.invalid` accounts).

## Target (verified read-only against staging D1 on 2026-12-24)
A personal merchant account, owner of one synthetic business, 1 confirmed MFA factor, 0 recovery codes, 0 live sessions, 0 security events. The other staging account (the Owner's personal account and its businesses) is never touched.

## Mechanism
The Worker has no admin reset route and email recovery is deferred, so the supported path is an Owner-run, single-account SQL import using the Worker's own scrypt parameters (N=16384 r=8 p=1, 16-byte salt; compatibility with the Python verifier is tested). One `wrangler d1 execute --file` import, hash only:
1. `UPDATE users` — only if id AND email AND the exact current hash match and the TCDC guard holds (not quarantined).
2. Only if step 1 took effect: delete this account's `sessions`, `merchant_mfa_enrol_sessions`, `merchant_mfa_login_proofs`; consume open `account_challenges` (rows kept); append an immutable `account_security_events` `password_reset`.
Not touched: MFA factor and sealed seed, recovery codes, MFA events, memberships, businesses, orders, audit history, other accounts. MFA stays mandatory at login. The replacement password is generated locally (28 random characters), held in a mode-600 file outside the repository, shown once on the Owner's terminal, never in chat, logs or GitHub.

## Owner procedure (Windows Git Bash)
```bash
cd /c/Users/katoh/TENTASHIP-DIGITAL-COMMERCE && git fetch origin main && git checkout main && git pull --ff-only
```
```bash
ACCOUNT_EMAIL='<synthetic email given in chat>' ACCOUNT_ID='<32-hex id given in chat>' bash scripts/staging-exec-security/reset-merchant-password.sh
```
The script stops unless the id and email match the database. You confirm by typing `ROTATE <email>`; optionally type the exposed old password (hidden, not stored) so the script can prove it no longer verifies. It records a time-travel bookmark, applies the import, verifies, writes redacted `EVIDENCE.txt`, and only on full PASS reveals the new password once. Then sign in once (password + authenticator) and set your own password in Account settings → Password. Send me `EVIDENCE.txt` (counts, first 8 hex of two SHA-256 hashes, PASS/FAIL only).

## Verification the script performs (read-only after the import)
Hash replaced; sessions = 0; MFA factor and recovery-code counts unchanged; memberships unchanged; exactly one new security event; account count unchanged; other accounts' hashes unchanged; no pending MFA proofs; new password verifies against the stored hash; old password (if supplied) does not.

## Evidence available before execution
`tests/test_merchant_password_reset.py` (7 offline tests on a synthetic database built from all 43 migrations): SQL result, hash compatibility, MFA/memberships/audit preservation, stale-hash and wrong-email no-ops, quarantine block, no password in the plan, input guards. Live evidence exists only after the Owner's run.

## Rollback
None needed for a synthetic credential. If verification FAILS the password is not revealed; send the evidence file. The pre-change time-travel bookmark is in the run folder.
