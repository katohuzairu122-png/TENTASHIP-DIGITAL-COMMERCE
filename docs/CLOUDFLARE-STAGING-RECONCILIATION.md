# Restricted staging activation — reconciliation checkpoint

Baseline main 309bcc7261b898ef105a6f1c220d561c57479e4b, merged PR #40.
Read-only live inspection on 19 December 2026: 97 application tables
(excluding Cloudflare internal tables), 28 indexes, 79 triggers, zero
foreign-key violations. Only licence_policy, platform_controls and
system_metadata are populated, one row each. product=TCDC. No
schema_migrations table; no worker_namespace. Staging R2 in APAC has zero
objects, managed public URL disabled and no custom domains. No Commerce
Worker script found. Earlier PRAGMA integrity_check was refused by D1;
do not claim physical integrity verification.

## Receipt preparation

Run from the merged candidate checkout with the existing authenticated
Wrangler environment and explicit CLOUDFLARE_ACCOUNT_ID:

    python scripts/cf_staging_reconcile.py

This executes read-only statements against the exact staging database UUID.
It builds an independent local baseline from the verified 33 original
migrations (207 statements), compares complete schema SQL, seed rows,
per-table counts and foreign keys. If any mismatch occurs, STOP. Do not
rerun the historical migrations or fabricate receipts. A pristine
comparison is not a managed recovery or production certificate.

After a passing read-only check, use --receipt-output with a new path
outside the repository to prepare 34 SQL statements: ledger creation
and 33 checksum receipts. Inspect them, then apply only with explicit
authority on the same staging target while no other writer is active.
Requery the full receipt ledger and compare with the immutable source.
The script never applies the output, sets markers, or deploys.

## Environment and deployment

cloudflare/staging-deployment-contract.json records the exact observed
staging resource targets, required asset binding, runtime compatibility,
secret name and disabled routes/previews/scheduler. It is a contract,
not a deployable configuration. The native application still enforces
loopback test mode. Do not bypass this by spoofing request hostnames.
A separately tested approved Access-protected hostname boundary must
precede any live HTTP staging exposure.

Following receipt reconciliation, generate a unique 32-hex namespace
outside source control, conditionally initialize the private R2 marker
tcdc-private-environment-v1 with exactly that value, and record the same
worker_namespace in D1 without replacing any existing marker. Recheck
both, verify R2 public access remains disabled. Keep MFA custody secret
out of repository, logs and chat. No production resources or public routes.
No further feature phases. All RB-01–RB-13 and Owner release signatures
retain their existing dispositions.

## STAGING-02 — completed remote reconciliation (2026-12-19)

PR #41 initial head a36c7360f0b5991dfdde99d695fd32acf5457a99 passed
all eight hosted workflows (D1 50443762704; browser 50443762659).
Under the Owner's continuation instruction, the existing staging resources
were verified and reconciled in place, not reprovisioned.

- Compared 204 live schema objects against the original SQL source:
  migrations 0001–0011: 56, 0012–0022: 66, 0023–0033: 82. Zero mismatches.
- Verified all 97 application table counts; only the three original seed
  tables contained rows, and the exact seed values matched the source.
- Registered schema_migrations and 33 checksum receipts from the immutable
  manifests. Read back all 33 version/hash pairs; all matched. No original
  migration statements replayed. Foreign-key check returned no rows.
- Verified private empty staging bucket with no public managed/custom domains.
  Generated a unique namespace, created the 32-byte private R2 environment
  marker, read its content back, inserted the matching D1 metadata key
  without replacing an existing marker, and verified equality.
- Namespace is not recorded in source; MFA custody secret remains unset.
  No Worker deployment, public routing, cron activation or production mutation.

The earlier pre-registration instructions are superseded for this database.
Do not rerun receipt generation or marker initialization. The new read-only
registered verification mode requires the expected namespace supplied via
the TCDC_NAMESPACE environment variable and verifies the 98-table schema
(including the ledger), original seeds, namespace, all receipt hashes and
foreign keys. It is intended for the still-pristine staging database before
any application data is seeded. R2 marker equality must be verified
separately through the private storage API.

    python scripts/cf_staging_reconcile.py --verify-registered

The R2 REST upload occurred only after confirming the bucket was empty and
private; the API upload operation did not offer a documented conditional
create header. The read-back and non-replacing D1 write were verified.
No cross-service transaction is claimed.

Remaining: authorize exact restricted staging hostname/Access policy, implement
and test the remote origin/Access boundary without weakening loopback guards,
configure actual secret custody, deploy and run controlled hosted acceptance.
No feature scope expansion; RB-01–RB-13 remain open. Latest post-registration
verification test changes require hosted CI.
