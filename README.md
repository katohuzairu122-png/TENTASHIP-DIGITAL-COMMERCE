# Tentaship Catalogue & Digital Commerce (TCDC) — v0.29.0

Independent cumulative local prototype, Batches 01–20. **Production release: NO-GO.** Use synthetic data only. Python 3.11+ and SQLite are provisional. Existing Tentaship Loyalty and Studio remain separate. No live financial processing or external activation.

## Local setup

```bash
python -m venv .venv
# Activate the virtual environment for your operating system.
pip install -r requirements.txt
python -m tcdc migrate
python -m tcdc.release
python -m tcdc serve
```

Open http://127.0.0.1:8080/ on an authorized local machine. Merchant workspace: `/merchant`; institutional workspace: `/platform`. The release preflight exit code indicates local schema status only, not production authorization. Production and non-loopback binding remain blocked. Do not expose using tunnels or proxies.

## Verification

```bash
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/batch20_rehearsal.py
# Browser acceptance requires Playwright and an authorized local Chromium installation.
PYTHONPATH=. python scripts/batch13_browser.py
```

Read `docs/BATCH-20-RELEASE-BLOCKERS.md` before any release decision. Evidence in `docs/batch20-*.txt`; prior batch reports and API contracts remain under docs. The latest prior integration README is archived in `docs/BATCH-19-README-ARCHIVE.md`.

No migration added; all 14 inherited migration files preserved. New readiness manifest check, direct config validation, authentication JSON recursion handling and local preflight. Full localization, live billing, real integrations, legal approval and production-grade infrastructure are not completed. The local benchmark measures lightweight HTTP only, not production capacity.

## PC-01 — Architecture preparation (v0.21.0)

Read `docs/PC01-ARCHITECTURE-DECISION.md`. The proposed production stack is unratified. The original release-blocker register remains authoritative. Review `docs/PC01-PORT-INVENTORY.json` or regenerate with `python -m tcdc.architecture`.

For a fresh **local synthetic** staging rehearsal only, choose a new directory whose parent exists:

```bash
python -m tcdc.staging init ./rehearsal-pc01
python -m tcdc.staging status ./rehearsal-pc01
python -m tcdc.staging serve ./rehearsal-pc01 --port 8081
```

The explicit staging launcher refuses existing directories at initialization and refuses mismatched markers, unsafe database paths, missing migrations and failed integrity checks at launch. It does not migrate on serve. Never expose this reference server publicly. No PostgreSQL adapter, production host or infrastructure provisioning is included.

## PC-02 — Identity security (v0.22.0)

New migration `0015_identity_security.sql`. See `docs/PC02-SECURITY-COMPLETION.md`. For **synthetic** accounts only, register locally, then a trusted OS operator may issue a challenge:

```bash
python -m tcdc.identity_security_cli verify owner@example.test
python -m tcdc.identity_security_cli recover owner@example.test
```

The CLI prints a one-time secret; share only with the intended local test participant. Use `/account-security` to confirm the challenge, rotate sessions, revoke sessions or review and accept invitations. A verified local owner can issue invitations from the merchant staff workspace. Admin rotation uses `python -m tcdc.platform_cli rotate ID --minutes 60`.

No real email delivery, identity proof, MFA, or SSO. Legacy local direct grants and unverified account access remain for compatibility and are release blockers. Never expose this prototype publicly. Run `PYTHONPATH=. python scripts/pc02_smoke.py` for the new loopback checks.

## PC-03 — Catalogue, inventory and customer experience (v0.23.0)

Local image upload and branch expiry reconciliation; see `docs/PC03-CATALOGUE-COMPLETION.md`. Install pinned dependencies with `pip install -r requirements.txt`, migrate locally, and visit `/merchant/images` or the merchant inventory workspace. Synthetic data only. Production remains blocked.

## PC-04 — Commercial transactions and fulfilment (v0.24.0)

Apply `0017_transaction_controls.sql` using `python -m tcdc migrate`. Open `/transactions` on the local synthetic server. The workspace links from order, request and finance tracking. See `docs/PC04-TRANSACTIONS-COMPLETION.md` for endpoints, rules and limitations. Run `PYTHONPATH=. python scripts/pc04_smoke.py` and `python -m unittest discover -s tests -v`.

No live payment provider, tax invoice, shipping integration or production approval. Cancel accepted orders only before work begins, with allocation evidence and no financial activity or intervening stock recount. Reservation conversion requires explicit guest price authorization followed by authorized merchant action. The original reservation tracking key tracks the converted order; keep it private.

## PC-05 — Industry-specific operations (v0.25.0)

Use `/merchant/operations` to access the authenticated local operations workspace. It supports a branch-specific hospitality preparation queue, per-entry minimum order/pack multiples, per-resource weekly booking windows (UTC), and private barcode mappings to current product variants. The existing catalogue/order/request/inventory engines remain authoritative. Policies are opt-in, revision-checked, and immediately apply to new estimates, submissions, amendments and merchant confirmation/acceptance; completed and accepted records are not silently rewritten. Existing offered quotations may still be accepted according to their original terms. Direct orders and product reservations retain a 100-unit line cap; quotations retain a 1,000,000-unit cap. Rules exceeding the direct cap intentionally require quotation rather than direct ordering. See `docs/PC05-INDUSTRY-OPERATIONS.md` for limits and evidence.

```bash
python -m tcdc migrate
PYTHONPATH=. python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/pc05_smoke.py
```

Production remains blocked. No external services or existing Tentaship systems have been changed.

## PC-06 — Licensing, subscriptions and billing (v0.26.0)

Apply `0019_subscription_controls.sql` through `python -m tcdc migrate` in an isolated synthetic environment. Merchant Licence workspace now shows enforcement mode, synthetic billing comparisons and eligible deployment drafts. Trusted local OS operator commands (not production authority):

```bash
python -m tcdc.subscription_cli policy strict --revision 0 --operator test-operator --reason 'Synthetic rehearsal'
python -m tcdc.licence_cli change_plan BUSINESS_ID --revision 1 --operator test-operator --reason 'Synthetic plan change' --plan growth
python -m tcdc.subscription_cli rehearse BUSINESS_ID SIM-example KWD 2500 2000 --revision 2 --operator test-operator --reason 'Synthetic comparison only'
```

Replace identifiers/revisions with current local fixture values. Strict enforcement defaults OFF for backward compatibility, is explicitly revision-controlled and is not approval to deploy. `local_compatibility` reverses the test policy with the current policy revision. No price, invoice, tax, provider payment, subscription contract, automatic renewal, proration, settlement verification or infrastructure provisioning is created. See `docs/PC06-LICENSING-COMPLETION.md`. Run `PYTHONPATH=. python scripts/pc06_smoke.py` and `python -m unittest discover -s tests -v`.

## PC-07 — Institutional governance and global compliance (v0.27.0)

- `python -m tcdc.platform_cli issue --label 'Local incident responder' --role auditor --profile incident_responder --minutes 60` issues a scoped local credential. Other profiles: `privacy_reviewer`, `audit_reviewer`. Use only synthetic data; credentials are printed once. Rotation preserves profile; revocation is inherited.
- `/platform/governance` is a separate reference-ID based workspace for scoped incident updates, privacy reviews, policy draft review and audit paging. Merchant owners use **Privacy requests** in `/merchant` to open or withdraw their own submitted case. No data subject request execution, policy approval, actual deletion or export occurs.
- Regional preferences support en/ar/fr/es/sw/de; translations apply to the small preferences panel only and are unreviewed.
- Offline backup checks reject linked source files and runtime-contained destinations; restore retains guest tracking hashes and must never be served. See `docs/PC07-GOVERNANCE-COMPLETION.md`.
- Run `python -m unittest discover -s tests -v` and `PYTHONPATH=. python scripts/pc07_smoke.py`. Production remains blocked.

## PC-08 — Production integration infrastructure (v0.28.0)
Owner-only integration key issuance and draft creation, external reads and POS checkpoints now enforce active assigned licences (unassigned compatibility remains only with strict mode off) and business suspension. Existing owner history and revocation/removal remain available. Resuming an eligible business can re-enable unexpired keys; revoke keys separately to prevent reuse.

New `/api/v1/businesses/{business_id}/integration-controls/` endpoints: GET/POST `jobs`, POST `attempt/{job_id}`, POST `domain-challenge/{draft_id}`, POST `domain-match/{challenge_id}`, GET `contracts`. All operations are local. Webhook job payloads are minimized order events, hashed and immutable. Manual simulated outcomes, bounded attempts (3), 30/60-second retries, dead-letter history; ephemeral HMAC rehearsal only, no outbound transport, endpoint URLs, persistent signing secret or background worker. A removed draft prevents subsequent attempts. Use `event_id` from the legacy integration feed for source sequences (legacy offset cursor remains unchanged).

`/api/v1/integrations/pos-sync` GET retrieves next tenant-scoped events; POST accepts `event_seq` and `expected_cursor` using a POS `events:read` key. It acknowledges sequential events per key; no external POS or order/inventory/financial mutation. A new key starts at zero. Domain challenges expire after 15 minutes; supplied TXT comparison is local only, never DNS proof or activation. Loyalty/Studio contracts are inactive proposed schemas only. See merchant Integration workspace and `docs/PC08-INTEGRATION-COMPLETION.md`. Production NO-GO.

## PC-09 — Comprehensive acceptance (v0.29.0)

Local release-candidate validation and request-boundary hardening, not production certification. Shared JSON decoding rejects duplicate keys, invalid UTF-8, unpaired surrogates, non-finite numbers, integers outside signed 64-bit range, nesting beyond 64, and invalid or truncated content lengths. Existing per-route body size limits are preserved. Valid multilingual input remains supported. All 21 migrations are unchanged.

Reproduce on a synthetic local workspace:

```bash
python -m unittest discover -s tests -v
PYTHONPATH=. python scripts/pc09_acceptance.py
PYTHONPATH=. python scripts/pc09_static_audit.py
PYTHONPATH=. python scripts/batch20_rehearsal.py
```

See `docs/PC09-ACCEPTANCE-REPORT.md` and `docs/PC09-RELEASE-GATE-REGISTER.md` for results and limitations. Browser navigation was blocked by the environment's administrator policy; run the existing browser acceptance scripts on an authorized development host. No bypass, live provider, deployment, real transaction or owner approval was performed. Production NO-GO.

## PC-10 — Staging rehearsal and final institutional release disposition (v0.30.0)

Production remains **NO-GO**. Generic staging commands now refuse automatic migration/start or job mutation; use `python -m tcdc.staging init/status/serve` with a fresh explicit local workspace. Use `PYTHONPATH=. python scripts/pc10_rehearsal.py` for isolated historical upgrade, injected-failure rollback and fresh offline recovery. `python -m tcdc.release_gate --require-production-ready` deliberately exits 2 while production is blocked. See `docs/PC10-STAGING-RUNBOOK.md`, `docs/PC10-OWNER-DECISION-INSTRUMENT.md` and `docs/PC10-COMPLETION.md`. No approval is inferred from the instruction to proceed. No external services or production activation.

## PCOM-B01 — Institutional Foundation (v0.31.0)

Adds a Participation profile section in `/merchant` and local owner/manager-scoped classification API. Create a regular synthetic account and business in the local merchant console, then select Participation profile and enrol the draft business. No physical shop is required. Existing published catalogues must first be withdrawn. A local platform operator can use `GET/PUT /api/v1/platform/pcom/{business_id}` for synthetic eligibility reviews; see `docs/PCOM-B01-CONTRACT.md` for exact fields. Real verification, payments, subscriptions and all production capabilities remain unauthorized. Existing legacy local tenants remain compatible. For current migration rehearsal, extract the previous v0.30.0 archive separately and run `PYTHONPATH=. python scripts/pcom_b01_upgrade.py --baseline-dir /path/to/TCDC-PC-10`. Older historical rehearsal scripts are version-specific. New tests: `PYTHONPATH=.:tests python -m unittest test_pcom_b01 -v`; HTTP: `PYTHONPATH=. python scripts/pcom_b01_smoke.py`. Full suite: `python -m unittest discover -s tests -v`. Use synthetic data only. See the architecture record and completion report for decisions and limitations.

## PCOM-B02 — Commercial Identity (v0.32.0)

Open `/merchant/personal` on the local server to create a synthetic account and private commercial profile, or sign in to an existing account to add more profiles. An internal default operational location is created automatically; no physical shop is required. Use only fictional personal and contact details. The legacy `/merchant` console remains available (separate sign-in). Additional private operational locations use the existing branch-scoped inventory engine, with generic public labels and no public addresses or pickup activation. See `docs/PCOM-B02-CONTRACT.md` for API and permissions. Real contact verification, legal eligibility, actual payment, fulfilment address disclosure and full mobile merchant dashboard remain outstanding. Local only, production NO-GO.

Validation commands: `python -m unittest discover -s tests -v`; `PYTHONPATH=. python scripts/pcom_b02_smoke.py`; `PYTHONPATH=. python scripts/pcom_b02_upgrade.py --baseline-dir /path/to/extracted/TCDC-PCOM-B01`; `PYTHONPATH=. python scripts/pcom_b02_browser.py` (requires an authorized browser environment). Historical rehearsal scripts are version-pinned and should be executed with their corresponding candidate. No shared or live database migration.

## PCOM-B03 (v0.33.0)
Open `/merchant/personal`, sign in and choose Open business. The same in-memory session supports overview, catalogue creation, entry name/description/price edits and private location stock initialization/reconciliation. Existing advanced details are preserved on edits. Prices use integer minor units. Advanced images, variants, publication, orders and appointments remain in the existing console; separate sign-in is still required there. No new migration or external activation.

## PCOM-B03-FINAL (v0.33.1)
Supersedes the B03 interface limitations above. Sign in at `/merchant/personal`, choose **Open business**, then Catalogue, Stock, Orders or Appointments. Catalogue supports human currency units, draft image and variation management, availability notes, publication, and opt-in commercial request settings. Stock offers weekly location-local availability; appointments use resource-level weekly UTC rules and duration ranges. Existing eligibility and licence gates apply. Image detachment changes the draft, not the prior publication or physical stored object. Availability note is advisory; no live checkout guarantee. See `docs/PCOM-B03-FINAL-COMPLETION.md` for precise scope and remaining B04/B05/B06 dependencies. Browser acceptance still blocked. Production NO-GO.

## PCOM-B04 — Digital Storefront (v0.34.0)
In `/merchant/personal`, select a profile, open Catalogue, create or select a catalogue and reserve a short storefront alias. Publish only after local synthetic eligibility review. Shareable local paths are `/shop/{business_id}`, `/s/{alias}`, and `/shop/{business_id}/item/{entry_id}`. Prior aliases redirect while published; withdrawal makes all links unavailable. The first catalogue binding is permanent in this candidate. QR downloads use the configured loopback origin. Read `docs/PCOM-B04-COMPLETION.md` for decisions, limitations and validation. No public hosting or production release is authorized.

## PCOM-B05 — Commercial Transactions (v0.35.0)

See `docs/PCOM-B05-CONTRACT.md`. Configure a permanent storefront in `/merchant/personal`, enable eligible ordering and local cash checkout, then use `/shop/{business_id}/checkout`. Customer contact data must be synthetic. Collection and explicitly zero-additional-fee delivery only; no provider traffic or real tax/payment processing. Run `PYTHONPATH=. python scripts/pcom_b05_smoke.py`, `python -m unittest discover -s tests -v`, and `PYTHONPATH=. python scripts/pcom_b05_browser.py` in an authorized browser environment. Production remains NO-GO.

## PCOM-B06 — Service Commerce (v0.36.0)
Open `/merchant/personal`, select a service/mixed business, add a service entry and booking resource, then configure Service schedule under Appointments. Use synthetic records only. Appointment modes are separately enabled in catalogue settings; PCOM eligibility and licensing still apply. See `docs/PCOM-B06-CONTRACT.md`. Run `python -m unittest discover -s tests -v`, `PYTHONPATH=. python scripts/pcom_b06_smoke.py` and `node scripts/pcom_b03_final_js_test.cjs`. Browser acceptance requires an authorized environment. Production NO-GO.

## PCOM-B07 — Growth and Operations (v0.37.0)
Open `/merchant/personal`, choose a commercial profile, then Alerts for local order/request/fulfilment updates and read receipts, or Menu for workspace complexity and provisional entitlement status. Customers see updates on `/track-order` and `/track-request` using existing private keys. Operator assignment is API-only; see `docs/PCOM-B07-CONTRACT.md`. No external delivery or live pricing. Use synthetic records only. Run `python -m unittest discover -s tests -v`, `PYTHONPATH=. python scripts/pcom_b07_smoke.py`, `node scripts/pcom_b03_final_js_test.cjs`, and `PYTHONPATH=. python scripts/pcom_b07_upgrade.py /path/to/TCDC-PCOM-B06-v0.36.0.zip`. Browser script `PYTHONPATH=. python scripts/pcom_b07_browser.py` requires authorized local navigation. Production remains NO-GO.

## PCOM-B08 — Institutional acceptance (v0.38.0)

Local synthetic candidate only. Run `python -m tcdc.staging init ./local-pilot` to initialize a fresh isolated synthetic workspace; `python -m tcdc.pcom_acceptance ./local-pilot` reports aggregate invariants and exits 1 when minimum record coverage is missing or violations exist. Run `PYTHONPATH=. python scripts/pcom_b08_pilot.py` for a fully disposable loopback pilot and offline recovery rehearsal. Exit 0 is local diagnostic success, never production or pilot authorization. `python -m tcdc.release_gate --require-production-ready` remains blocked. Restored offline databases have tracking hashes replaced and a quarantine marker; do not activate them. See `docs/PCOM-B08-ACCEPTANCE.md`. Browser and independent security gates remain open.

## Institutional repository transition (IPT-01)
See `docs/IPT01-REPOSITORY-RUNBOOK.md` for the private-repository import procedure and release boundaries. Historical logs remain in the verified v0.38.0 release archive; the source manifest records their checksums. This is a local-only baseline, not a production deployment.
