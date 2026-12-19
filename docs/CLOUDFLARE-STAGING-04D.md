# STAGING-04D — Institutional custody recovery and restricted transaction authorization

Date: 2026-12-19. Scope: restricted synthetic staging only. Production/public activation remains NO-GO.

## Observed preflight

Read-only live Cloudflare evidence: serving version e5cdd1c5-26ce-4e73-a0bc-4b88c58a0175 at 100%; exact-host Access allowlist unchanged (one approved tester, one-hour session), D1/R2 staging bindings, both encrypted secret names retained, no workers.dev/preview URLs or schedules. 33 migration receipts and zero foreign-key violations. Zero institutional accounts, MFA factors, institutional sessions, identity/auth events, commerce orders and catalogue publication versions; no named institutional authority mode. Prior private merchant media is not a factor custody record.

STAGING-03 installed the original 32-byte random MFA custody key directly into a write-only Cloudflare secret with no independent recovery copy. Its value is not retrievable through Cloudflare secret metadata and must not be extracted, guessed, logged or disclosed. There are no encrypted factors to preserve, but **replacement of the existing staging MFA custody secret requires explicit Owner authorization and verified independent recovery of the replacement key**. Preserve the other staging Access secret and all security gates. Recheck zero institutional records and deployment/isolation immediately before any future replacement; stop if any account, factor, session, authority mode, binding or version changed.

## Owner workstation recovery preparation (offline)

The dependency-free Node 24 tool `cloudflare/tools/staging-custody.mjs` creates and verifies a staging-scoped encrypted escrow envelope, using a CSPRNG 32-byte key, scrypt (fixed N=131072, r=8, p=1), random salt/nonce, AES-256-GCM, and authenticated scope and fingerprint. Input passphrase is hidden in a private interactive terminal; neither the key nor passphrase is printed, sent over a network, put in command arguments/environment or written in plaintext. File creation is exclusive and outside the repository. The recovery fingerprint is a nonsecret 128-bit digest identifier of a random key, not the key.

On the Owner's trusted machine, use an absolute file path in an existing, Owner-controlled private directory **outside this repo**. For example, from PowerShell at the repository root:

```powershell
node cloudflare/tools/staging-custody.mjs create "$HOME\tcdc-staging-custody.enc.json"
```

Choose a unique strong passphrase (20–128 printable ASCII characters) and retain it separately in an Owner-controlled password manager. Do not save plaintext key, passphrase, or envelope in source, chat, CI, general cloud drives or unapproved shared storage. The tool prints only the fingerprint. Keep the encrypted envelope in two independently controlled private recovery locations, with the passphrase separately secured. Copying beside the original on the same disk is not independent recovery.

On the separate trusted recovery location/device, obtain the verified tool from the merged commit and run:

```powershell
node cloudflare/tools/staging-custody.mjs verify "ABSOLUTE_PATH_TO_INDEPENDENT_ENCRYPTED_COPY" RECOVERY_FINGERPRINT
```

Confirm that the output is RECOVERY VERIFIED for the same fingerprint. Report only the fingerprint and independent-copy verification status; never send the envelope, passphrase, API token or key. The tool verifies decryptability and exact key identity; actual independence of the recovery location requires Owner attestation. It is deliberately offline and does not install the secret. Windows file mode is not a replacement for private storage ACLs. Encrypted files must be kept outside the repository.

Test: `node --test cloudflare/tools/staging-custody.test.mjs`. Temporary synthetic fixtures only; validates decryptability of a copy, invalid passphrase, altered authentication tag/fingerprint, wrong environment scope, weak passphrase rejection, no overwrite, repo-path rejection, oversized envelope and symlink rejection on supported systems. Hosted Linux and Windows CI runs the same test without secrets.

## Restricted transaction authorization remains gated

The current Worker implements application enrollment confirmation, MFA setup/confirmation, login and session handling. However, trusted issuance, factor authorization and named authority activation are local/rehearsal functions only; exposing those administrative commands to staging needs a separately reviewed staging-only operator-controlled mechanism. An outer Cloudflare Access login is not application institutional authorization. No direct remote SQL mutations to issue, authorize or activate accounts, no generic issuance API and no legacy token bypass.

After verified independent escrow and explicit approval, prepare a narrow staging-only installation procedure capable of restoring the exact escrowed key to the designated binding without printing it. Read back deployment/secret names and unchanged security settings; do not assume metadata proves secret equality. Only then propose a named *synthetic* institutional identity and a minimal, one-time, auditable authorization path tied to the dedicated test profile and existing review checks. Preserve unrelated staging tenants and deny arbitrary scope; do not use actual identity claims or enable payments. Retest failure-before-review, merchant/non-role denial, review eligibility, scoped revocation and transaction compensation. No publication, storefront address reservation, ordering or requests until those gates are closed and the Owner authorizes the test. Separate recovery/restore drill and final signature remain open.

## Disposition

Preflight verified. Independent escrow tool implemented; no actual escrow key generated by the assistant, no key replacement, no new secret or institutional identity, no live transaction or Cloudflare write, and no production change in this code/documentation slice. Operational custody recovery and restricted transaction authorization remain pending the Owner's independent proof and explicit authorization.
