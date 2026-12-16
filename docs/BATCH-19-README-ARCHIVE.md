# TCDC v0.19.0 — Integration Infrastructure

Independent cumulative local Python/SQLite prototype extending Batch 18. Use synthetic data only. Install `pip install -r requirements.txt`, run `python -m tcdc migrate` and `python -m tcdc serve`; loopback only, production blocked.

## Integration scope

- **19A:** Owner-issued, revocable, single-scope read-only API credentials, hash-at-rest, random 256-bit secret shown once. `orders:read` retrieves a tenant's order by ID; `events:read` returns an append-only order-state feed with a tenant-local ordinal cursor, up to 100 events per page, including history. HMAC-SHA256 offline signature/verification helpers bind timestamp and payload; no actual outbound delivery, secret storage for webhook signing, retries, replay deduplication, destination verification or endpoint subscription. Do not use this preview as a production webhook receiver.
- **19B:** POS-labelled credentials use the same read-only interface. No POS vendor integration, external order creation, inventory writes, payment synchronization or device provisioning. An owner must deliberately grant access to historical order content and revoke the key when no longer needed.
- **19C:** Draft hostname records for domain/website integrations. DNS-safe ASCII form validation only, no DNS lookup/ownership proof, certificates, proxy, iframe, custom-domain routing or domain purchases. Same hostname may appear in multiple tenants' draft records; this is not a claim of ownership.
- **19D/E:** Fixed inactive Loyalty and Studio draft records. No external credentials, calls, shared identity, synchronization, data transfer or changes to other Tentaship products.

## Merchant UI and API

Open `/merchant` → Integrations. Owner only; manager and staff cannot issue keys. Credentials are shown once after issue and kept out of persistent browser storage by this UI. Use authorization header, never query strings. Use the existing merchant session for management and integration key for read operations.

| Method | Route | Contract |
|---|---|---|
| GET | `/api/v1/businesses/{business_id}/integrations` | Key metadata and inactive drafts; no hashes or secrets |
| POST | `/api/v1/businesses/{business_id}/integrations/keys` | `{"label":"Local POS","kind":"pos","scope":"orders:read","ttl_seconds":3600}` |
| DELETE | `/api/v1/businesses/{business_id}/integrations/keys/{id}` | Revoke immediately |
| POST | `/api/v1/businesses/{business_id}/integrations/drafts` | `{"kind":"domain","target":"shop.example.com"}` |
| DELETE | `/api/v1/businesses/{business_id}/integrations/drafts/{id}` | Remove inactive draft |
| GET | `/api/v1/integrations/orders/{order_id}` | Scoped order lines and totals, not verified settlement |
| GET | `/api/v1/integrations/events?after=0` | Scoped order-state event feed, next_cursor and has_more |

Draft kinds: `domain`, `website` (hostname only), `webhook` (label only), `loyalty` (target `loyalty`), `studio` (target `studio`). No activation endpoint. Merchant session and platform credentials cannot substitute for integration keys. Keys cannot substitute for merchant sessions. Max 10 active keys and 100 drafts per tenant, 60–86400 seconds validity. Draft creation is idempotent per tenant/kind/normalized target. Owner grant/revoke and draft changes are audited. Read API is rate-limited by source IP (600/minute, local prototype). Existing key grants survive merchant logout; explicit revocation or expiry ends access. Integration reads are not tied to licence state, business pause or commercial order controls; production policy must be decided before activation. API has no write path for external credentials. Cursor uses an indexed tenant-local offset; high-volume pagination requires redesign. Key lists are capped at newest 100 records.

## Validation and safety

- 239 inherited regression tests and 10 new integration tests passed in separate runs (249 total); see docs/batch19-inherited.txt and docs/batch19-new-tests.txt.
- `PYTHONPATH=. python scripts/batch19_smoke.py`: 22 loopback HTTP checks passed.
- `node --check tcdc/static/merchant.js`: pass.
- New migration `0014_integrations.sql` adds two integration tables and indexes. All 13 earlier migrations unchanged. Inherited current-schema count expectations changed from 13 to 14.
- Offline restore rehearsal revokes copied integration keys as well as prior merchant/admin credentials. Source database stays unchanged.
- Browser interaction, accessibility, penetration testing, provider compatibility, production TLS, outbound signing key rotation, delivery scheduling, integration observability and commercial entitlement policies remain unverified or incomplete. No external calls, expenditure, production release or changes to Tentaship Loyalty/Studio.
