# STAGING-04D — Institutional custody recovery and restricted transaction authorization

Date: 2026-12-19. Scope: restricted synthetic staging only. Production/public activation remains NO-GO.

## Observed preflight

Read-only live Cloudflare evidence: serving version e5cdd1c5-26ce-4e73-a0bc-4b88c58a0175 at 100%; exact-host Access allowlist unchanged (one approved tester, one-hour session), D1/R2 staging bindings, both encrypted secret names retained, no workers.dev/preview URLs or schedules. 33 migration receipts and zero foreign-key violations. Zero institutional accounts, MFA factors, institutional sessions, identity/auth events, commerce orders and catalogue publication versions; no named institutional authority mode. Prior private merchant media is not a factor custody record.

STAGING-03 installed the original 32-byte random MFA custody key directly into a write-only Cloudflare secret with no independent recovery copy. Its value is not retrievable through Cloudflare secret metadata and must not be extracted, guessed, logged or disclosed. There are no encrypted factors to preserve, but **Owner authorization was supplied on 2026-12-19 for replacement of only the staging MFA custody key, conditional on verified independent recovery of the replacement key**. No key has been replaced yet. Preserve the other staging Access secret and all security gates. Recheck zero institutional records and deployment/isolation immediately before any future replacement; stop if any account, factor, session, authority mode, binding or version changed.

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

## Conditional installation — Owner workstation only

The Owner has authorized replacement **after** independent recovery verification. Once the primary and independently stored encrypted recovery file both exist, have been separately verified, and are accessible from the trusted workstation (e.g. distinct private storage and removable recovery device), use the installer. Pause any competing staging changes. The software checks distinct files, decrypts both, compares the full keys and fingerprint, and requires the Owner to attest true storage independence. It cannot independently establish that two copies are in different physical custody.

Use a short-lived Cloudflare API token scoped to the exact account, and where supported the exact staging Worker, with Workers Scripts Write, D1 Read and Access Apps and Policies Read. No D1 Write, Access Write, production or other unnecessary permissions; revoke the token after completion. The tool prompts for the token and approved tester email in the local private terminal without echo; never put the token on the command line, in source, or in chat.

```powershell
node cloudflare/tools/staging-custody-install.mjs "$HOME\tcdc-staging-custody.enc.json" "D:\private-recovery\tcdc-staging-custody.enc.json" RECOVERY_FINGERPRINT --attest-independent-recovery
```

Replace both example paths with the real independently stored files and the fingerprint with the verified nonsecret identifier. The installer hard-pins the previously validated account, staging Worker, deployment/version, D1, R2 and exact Access application/policy. It checks one 100% deployed version, no alternate URLs or cron, one matching approved email, one custom domain, both existing secrets, the unchanged script and runtime, all 12 binding types, zero institutional accounts/factors/sessions/audit events and authority mode, zero transaction/publication activation, 33 migrations and zero foreign-key violations. It refuses any drift, then sends exactly one PUT to replace only TCDC_MFA_CUSTODY, with no D1 mutations. No network or API credential is used by the offline create/verify tool or hosted tests. A preflight rejection means no write. On an ambiguous PUT or verification failure, stop and do not retry; independently inspect Cloudflare before any follow-up. A newly uploaded but inactive version is reported, not automatically deployed. Active success reports only the fingerprint, version and deployment identifiers; matching secret values cannot be read back from Cloudflare. Functional MFA acceptance remains a separate gate.

Test: `node --test cloudflare/tools/staging-custody-install.test.mjs` uses a mock, never a live token or network. It validates the exact one-secret mutation, no writes on drift or mismatch, active versus uploaded-only disposition, and no retry on ambiguous post-mutation outcome.

## Restricted transaction authorization remains gated

The current Worker implements application enrollment confirmation, MFA setup/confirmation, login and session handling. However, trusted issuance, factor authorization and named authority activation are local/rehearsal functions only; exposing those administrative commands to staging needs a separately reviewed staging-only operator-controlled mechanism. An outer Cloudflare Access login is not application institutional authorization. No direct remote SQL mutations to issue, authorize or activate accounts, no generic issuance API and no legacy token bypass.

After verified independent escrow, complete the Owner-operated installation and separately read back deployment/secret names and unchanged security settings; do not assume metadata proves secret equality. Only then propose a named *synthetic* institutional identity and a minimal, one-time, auditable authorization path tied to the dedicated test profile and existing review checks. Preserve unrelated staging tenants and deny arbitrary scope; do not use actual identity claims or enable payments. Retest failure-before-review, merchant/non-role denial, review eligibility, scoped revocation and transaction compensation. No publication, storefront address reservation, ordering or requests until those gates are closed and the Owner authorizes the test. Separate recovery/restore drill and final signature remain open.

## Disposition

Preflight verified. Independent escrow and conditional installer implemented; no actual escrow key generated by the assistant, no key replacement, no new secret or institutional identity, no live transaction or Cloudflare write, and no production change in this code/documentation slice. Operational custody recovery and restricted transaction authorization remain pending Owner-performed independent proof and installation under the recorded conditional authorization.


## STAGING-BRAND-01 restricted deployment and custody pin reconciliation (2026-12-19)

PR #50 merged at `ab2086458deaa43dc92b8deac8eb4d264bc860c3` after nine hosted workflows passed (including the mobile merchant browser suite). Cloudflare version 8 `08269755-4969-4ce2-9c1f-f35876472424`, deployment `3bb0be93-0e9a-4d0c-bc70-2ce8400e233d`, served 100% of the restricted staging Worker at the time of that release. The asset manifest covered all 17 allowed files; eight HTML/CSS assets needed upload. The 34 Worker modules, script ETag `c8373849501007c08a9a82565d54baaf14a5688f92fb2468d0db6e55d257b79e`, runtime configuration and 12 bindings were verified unchanged before promotion. Both existing secret bindings were inherited using strict binding resolution, without key extraction or replacement. Post-deployment readback confirmed the exact staging hostname and one-tester Access policy, one-hour session, private staging D1/R2 references, disabled alternate URLs and no scheduled triggers. Read-only database checks confirmed 33 migration receipts, zero foreign-key violations and zero institutional accounts/factors/sessions, commerce/checkout orders and enabled profiles.

At that release the installer and mocked test baselines were reconciled to that audited deployment; all independent escrow, scoped PUT, exact pin and fail-closed checks remain in force. This update does not authorize key installation before Owner recovery verification. The old deployment remains historical rollback evidence, not an approved installer target. Authenticated live branding visual acceptance remains Owner-performed and pending; hosted browser CI is not live-browser certification. No production release, payment, publication or institutional activation was performed.


## STAGING-BRAND-03 consolidated restricted deployment and custody pin reconciliation (2026-12-19)

Owner merged PR #53 at `7f54c3871c5081737fa23bbbc3d4b2a552af3058`. PR #52 responsive foundation was already merged. The final PR head passed nine hosted workflows and the merged main commit passed all seven push workflows, including browser and local acceptance. Concurrent COMMERCE-UX-01C/D PR #54 was unmerged and excluded; its overlapping files and reconciliation requirements were communicated on #54. No changes to that branch were made.

Version 9 `fb88fb58-1bb5-4095-aef2-b4dd53e7a351` is active at 100% on the restricted staging Worker, deployment `bdb91bd8-8b61-422c-8280-d3e32c9f43b0`, deployed 2026-12-19 14:12:14 UTC. All 17 allowed assets were supplied and uploaded, with every asset verified against its merged Git blob SHA. All 34 downloaded Worker modules matched merged main byte-for-byte. Read-back confirmed identical script ETag, runtime configuration (including Worker-first asset routing), 12 binding types and resource references; both existing secret bindings were strictly inherited. Cloudflare Access remained exact hostname, one tester, one-hour session, with workers.dev/preview URLs and scheduled triggers disabled. Read-only D1 checks verified all 33 migration receipts, zero foreign-key violations, zero institutional accounts/factors/sessions/identity/auth events, commerce and checkout orders, commercial requests, inventory reservations, catalogue versions, reservation conversions, allocation receipts, authority mode and enabled profiles. No production change, no migration or commercial mutation, no custody replacement.

Authenticated live desktop browser acceptance at 1363×936 passed after reload and synthetic merchant sign-in. The official mark, Commerce wordmark and STAGING / TEST label remained visible; the compact signed-in header measured 49px and business workspace began at 174px; one task panel was visible, profile return restored focus, private location remained restricted, catalogue draft revision 5 and disabled orders/quotations were intact, attached 480×320 synthetic image preview rendered, sticky brand remained at top, stock was 4 available/0 reserved, and orders/quotations were empty. No horizontal overflow in observed desktop views. Hosted responsive browser tests cover 320–1920px. Actual handset acceptance remains Owner-performed and pending; desktop visual checks are not a live handset certification.

The conditional installer and its mock baseline now pin version 9 and deployment above, and reject the former version-8 and pre-branding deployments. Existing recovery attestation, exact security/DB checks, one-PUT boundary, no retry on ambiguity and separate functional MFA acceptance remain unchanged. Historical deployment identifiers are evidence only. Independent recovery and key installation remain deferred to the Owner workstation, and are not authorized by this evidence-only update.
