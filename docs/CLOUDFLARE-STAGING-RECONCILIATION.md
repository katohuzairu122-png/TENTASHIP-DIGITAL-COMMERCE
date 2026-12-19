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
