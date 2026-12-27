# TCDC production-final R06 — verified pilot email and encrypted offline custody
Owner-approved 2026-12-27; implementation and preparation only. Production NO-GO.
No migration, route, Access policy, public signup, paid subscription, release pin or mandatory gate is changed.

## Pilot recovery (USD 0)
The existing support route forwards inbound messages to the verified private support mailbox (separate from merchant identity).
An independent read of the two restricted Access policies showed one named pilot identity per environment; that existing owner identity
is now a verified Cloudflare Email Routing destination. Cloudflare Email Sending limits returned `recipient_mode: verified_only`.
A synthetic message from `support@tentaship.uk` to that identity was accepted as delivered and independently found in the destination inbox.
This is provider-level delivery evidence, NOT a live account-recovery flow. No recovery token was sent.
No other identity was added to Access, no paid plan or arbitrary-recipient sending was enabled.

The Cloudflare free-mode requirement is explicit: https://developers.cloudflare.com/email-service/platform/pricing/.
Separate destinations must be individually verified before inclusion. The app only sends to a configured lowercase, unique list of 1–20
approved pilot addresses which is also a subset of the existing restricted Access secret allowlist. The native binding restricts both
allowed destinations and the sender. Public-production and the legacy unrestricted provider mode cannot activate this path.
The existing MFA enforcement, hashed single-use expiring recovery token, enumeration-resistant response and session revocation remain unchanged.
Email is disabled by default; no sender binding is included unless explicitly enabled. The verification token is discarded before preflight/Wrangler.
No addresses or credentials belong in Git, CI evidence, chat, or logs; enabled-mode Wrangler diagnostic text is withheld.

### Protected owner acceptance order
1. Only after R06 hosted CI and merge, create the coordinated staging pin from the reviewed merge commit/package and run the existing
   staging protected workflow in verify-only mode. Ledger 47 is forward recovery; preserve recorded profiles/MFA counts.
2. In the **staging** GitHub Environment only, configure secret `TCDC_PILOT_EMAIL_RECIPIENTS` as a JSON array of the individually verified
   lowercased existing Access identities. Secret `TCDC_PILOT_EMAIL_READ_TOKEN` needs account-scoped Cloudflare **Email Routing Addresses Read**
   and **Email Sending Read**, no other permissions. Set Environment variable `TCDC_PILOT_EMAIL_ENABLED=true` only for the approved test.
   This does not authorize a deploy, and does not copy credentials to production. If unset/false, email remains off.
3. Run protected verify-only, then obtain the existing owner staging approval for the deploy. Confirm the provider binding is recipient/sender
   restricted, the source is pinned, and the live runtime still rejects anonymous/public access.
4. With a consenting synthetic pilot account on the same verified identity, request email verification and password recovery through staging.
   Verify one-time links/expiry, no token in request line or logs, no unverified recipient delivery, no account-enumeration response change,
   revoked sessions after reset, mandatory MFA remains required on login, and old token/recovery-link replay is refused. Record redacted evidence.
   Direct delivery of the synthetic provider message is not this acceptance. Pinned Wrangler binding dry-run and actual staging sending remain unrun.
5. Production values may be configured separately only after staging acceptance, owner credential configuration and all release gates.
   No arbitrary-recipient sending or unrestricted registration. A future public release requires a separately approved recovery delivery solution.

## Encrypted owner offline custody (D1 + R2)
Approved custody is a copy on existing owner-controlled encrypted storage, not a hosted CI artifact and not another Cloudflare bucket.
`scripts/pilot-custody/custody.py` captures the exact fixed Commerce environment via authenticated Cloudflare reads/export and complete paginated R2 inventory.
It verifies resource identity; 46/47 reviewed migration receipt hashes and exact per-table counts before and after; R2 inventory, ETags, size and SHA-256;
every R2 canonical reference must be recoverable from its D1 media metadata. The export bookmark stays inside the encrypted manifest.
The D1 export may temporarily block database requests: do not capture live active traffic. Owner must establish a quiescent maintenance window,
verify available account free allowances, and use the least-privilege token (D1 read/export and R2 read for the fixed Commerce resources only).
Stop if Cloudflare refuses a permission rather than broadening it automatically. No production restore, R2 upload, delete or migration is implemented.

The archive uses streamed AES-256-GCM with random per-archive IV and authenticated header, a separate 32-byte random key, and exclusive publication
after an independent authenticated reopen. Local restore imports the SQLite export, checks integrity and foreign keys, matches the manifest counts
and migration ledger, and verifies all R2 object hashes and D1 references. Verification never writes remote state.
The before/after snapshots detect count and inventory drift, not every possible equal-count concurrent update: real capture requires owner-enforced quiescence.
The scratch volume must already be encrypted, with sufficient free space for multiple copies (including the local SQLite restoration);
ordinary deletion is not secure erasure on SSDs. Do not use a hosted runner, synced plaintext folder, repository, or public storage.
Keep the key separately on existing owner-controlled protected storage with its own recovery copy. Do not share it in chat.
The separate MFA custody key remains in its existing owner-approved escrow/key-ring process; this tool never retrieves Worker secrets.

Example Git Bash owner procedure (replace placeholders with your actual encrypted volumes; use current reviewed source):
```bash
# Generate the key ONCE, outside the repo, in independently protected custody.
node scripts/pilot-custody/crypto-archive.mjs init-key /path/to/protected-key-volume/tcdc.key
# Set the least-privilege read/export token locally without echoing or recording it in shell history.
read -rsp 'Cloudflare custody token: ' TCDC_CUSTODY_READ_TOKEN; echo
export TCDC_CUSTODY_READ_TOKEN
python3 scripts/pilot-custody/custody.py capture --environment staging \
  --key /path/to/protected-key-volume/tcdc.key --archive /path/to/encrypted-storage/staging-001.tcdcbk \
  --scratch /path/to/encrypted-scratch --confirm 'CAPTURE QUIESCENT STAGING'
unset TCDC_CUSTODY_READ_TOKEN
# Independent restore verification, no network or credentials.
python3 scripts/pilot-custody/custody.py verify --environment staging \
  --key /path/to/protected-key-volume/tcdc.key --archive /path/to/encrypted-storage/staging-001.tcdcbk \
  --scratch /path/to/encrypted-scratch --confirm 'VERIFY OFFLINE STAGING'
```
After staged proof, establish the production maintenance window and run the equivalent commands with `--environment production`,
a unique production archive name, and exact confirmations `CAPTURE QUIESCENT PRODUCTION` / `VERIFY OFFLINE PRODUCTION`.
Retain only redacted summary (environment, object/row counts and encrypted archive SHA-256) as release evidence; no archive, bookmark, raw SQL,
object key, token or key in GitHub. Preserve existing retention policy; owner must confirm where, cadence and copy retention with legal review.
A real owner-custodied backup and separate restore verification, not the synthetic tests, are mandatory before marking the production backup gate passed.

## Validation status
Targeted local: pilot email 5/5, encrypted custody 5/5, production workflow 18/18, pipeline integration 3/3 (also reruns email unit tests).
Live provider verified-only delivery independently observed; live R2 read-only inventory shape verified (short final page omits pagination info).
Full hosted CI and protected staging/recovery/backup acceptance remain pending. No actual D1 export, production app deploy, credential rotation,
Access change, public registration or passed release-gate transition in this operation. Preserve all ten gates, production pin UNSET and
the owner review requirement with prevent-self-review enabled. Final production source must include the support-page change and R06.
