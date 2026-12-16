# TCDC v0.17.0 — Institutional Platform Control Console

Cumulative local Python/SQLite prototype extending Batch 16. Install `pip install -r requirements.txt`. With the same local `TCDC_ENV` and `TCDC_DATA_DIR`, run `python -m tcdc migrate`, then issue a synthetic administrator credential and start the application:

```sh
python -m tcdc.platform_cli issue --label local-operator --role operator --minutes 60
python -m tcdc serve
```

Open `http://127.0.0.1:8080/platform` and enter the returned access key in the credential field. Keep the credential confidential; its plaintext is returned only at issuance, never stored by the server or the browser application. Do not use production customer data. Revoke with `python -m tcdc.platform_cli revoke CREDENTIAL_ID`. Clearing access in the browser removes the in-memory credential but does not revoke it. Credentials expire automatically; validity is 1–480 minutes. `auditor` credentials read but cannot change platform state. The OS-authorized CLI is the local trust root; labels do not establish verified human identities. Existing merchant sessions cannot access platform APIs, and platform keys cannot authenticate to merchant APIs. No online credential issuance endpoint. Existing local licence CLI remains separate.

## Capabilities and scope

- 17A: independent operator/auditor access, separate hashed expiring credentials, role-checked API and `/platform` console shell, local issuance/revocation. No production SSO, MFA, human identity proofing or remote admin authorization.
- 17B: read-only business register with governance and licence status; normal, review (informational), paused (blocks new order/request writes). Revision checks and reason-bound audit. No business deletion, impersonation, customer record access or blanket account suspension. Existing operations remain available as specified below.
- 17C: independent global pause flags for new orders and commercial requests. Gates run within the existing transaction; discovery reflects pauses. Paused businesses cannot enable affected modes or submit new commercial requests. Existing idempotent retries, catalogue browsing, withdrawal, tracking and existing processing remain available. No production deployment switch. Controls start unpaused in local environments only.
- 17D: open/resolve incident register with four severity levels; reason-bound immutable platform events for credential issuance/revocation, governance, controls and incident changes. Audit rows contain operator credential IDs, action, target, reason and time. Do not enter personal data or secrets in free-text fields. Database administrators can alter SQLite itself; no independent tamper-evident external audit archive, security event alerting, incident assignment or case evidence system.
- 17E: local DB and WAL byte sizes, migration count, tenant/branch/catalogue/order counts, open incidents, background job states. Provider costs are explicitly null/unconnected. No external uptime, cloud spend, resource utilization, billing APIs or budget enforcement. Data is a manually refreshed snapshot, not production health certification.

`/api/v1/platform/{overview,controls,businesses,incidents,audit}` are separate protected routes. Operator POST mutations use revision checks (incident creation is new-record issuance); read lists are bounded at 100, with no pagination yet. Business listing intentionally excludes customer contacts, user records, credential material and order details. Free-text incident/audit content is not automatically scrubbed; synthetic data only. Console uses textContent for dynamic rendering and keeps its key only in memory. Static console shell is public, data APIs are not. Browser interaction, layout and accessibility remain unverified. UI presents a basic local control workspace, not a full commercial administrator interface.

## Validation

- `python -m unittest discover -s tests -v`: 230/230 (221 inherited + 9 new). Migration-count assertions updated from 11 to 12; original SQL files unchanged. Tests include distinct authorization, auditor denial, expiry/revocation, pause and existing-order continuity, tenant scope, concurrent control revisions, incident transitions, immutable audit and migration from v0.16.0.
- `PYTHONPATH=. python scripts/batch17_smoke.py`: 17/17 real HTTP checks.
- `node --check tcdc/static/platform.js`: pass.
- No live provider calls, real customer activity, external provisioning or payments. See `docs/batch17-tests.txt`, `docs/batch17-http.txt`, and `docs/BATCH-17-COMPLETION.md`.

## Decisions and remaining work

Local credential scheme, operator/auditor split, pause semantics, incident severity levels, bounded lists and the audit reason limit are provisional. Existing unassigned local licence behavior remains. Full production identity, granular RBAC, MFA, stronger audit, account suspension, licence management through the platform console, security alerting, provider health/spend integration, pagination, retention and legal review remain open. Production and non-loopback configuration remain blocked. Next: Batch 18 — Global Operations and Compliance.
