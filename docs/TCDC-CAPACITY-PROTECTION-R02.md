# TCDC-PRODUCTION-FINAL-R02 — Capacity protection (provisional, local; nothing deployed)

## Owner decisions applied
Profile ceiling 1,000; platform-wide catalogue ceiling 10,000 entries; aggregate media ceiling 2 GB; **no fixed per-business listing limit**; warning 70 %, critical 85 %, restriction of new resource-consuming operations 95 %; USD 0 budget; domain tentaship.uk. Every value is configurable.

## What is enforced, and how
| Resource | Counter (migration 0047, trigger-maintained) | Restriction point (default) | Enforcing statement |
|---|---|---|---|
| Profiles | `capacity_usage.profiles` | 950 of 1,000 | registration and additional-profile creation (`createProfile`) |
| Entries (non-archived) | `capacity_usage.entries` | 9,500 of 10,000 | create, duplicate, restore-from-archive |
| Media bytes | `capacity_usage.media_bytes` | 95 % of the **effective** media ceiling | image upload, duplicate-with-pictures |

* **Concurrency**: the ceiling is a predicate inside the same conditional `INSERT` that creates the resource and D1 serializes writes, so parallel requests cannot all pass. Tests fire 10 and 14 simultaneous creations and prove exactly the remaining room succeeds.
* **O(1) reads**: counters avoid scanning up to 10,000 entries (and the media table) on every write, which would burn the free daily row-read allowance. This is why migration 0047 exists (technically necessary; SQLite cannot cheaply count under the D1 free read budget).
* **Never blocked at the ceiling**: existing data, public browsing, order/request tracking, sign-in, archival, withdrawal, media cleanup, replay of an already-created profile.
* **Resource-reducing**: archiving an entry lowers the counter; restoring one needs room. Cleanup of old unreferenced images (migration 0045) lowers `media_bytes` through the delete trigger.
* **Merchant message** (HTTP 503 `capacity_restricted`): "Tentaship has reached its safe capacity for new accounts, products or pictures. Your existing business, customers and orders are not affected. Please try again later." No internal numbers are shown.
* **Per-business fairness**: one business may hold at most `business_media_percent` (default 10 %) of the effective media ceiling. This is a tenant-fairness guard, not a commercial limit. The earlier hard-coded 100-images-per-business cap and the policy listing cap for free grants were removed. Technical anti-abuse shape limits remain (200 entries per catalogue, 5 pictures per product, 2,000 pictures per catalogue on duplicate).
* **Audit**: refusals write one `capacity.restricted` platform event per resource per hour (de-duplicated, no personal data); operator reads write `capacity.level.<warning|critical|restricted>` events (hourly de-duplicated); reconciliation writes `capacity.reconcile`.
* **Monitoring**: `GET /api/v1/platform/capacity` (named institutional session with `overview.read`: operator or auditor) returns used/ceiling/percent/level per resource, thresholds and the live D1 size. `POST /api/v1/platform/capacity/reconcile` (operator, `pcom.write`) recomputes the counters from authoritative rows, repairs drift atomically and audits it. Merchant, anonymous and unknown tokens receive one uniform refusal.

## Configuration (Worker variables, all optional; invalid values fail closed with `storage_unavailable`)
`TCDC_CAPACITY_PROFILES`, `TCDC_CAPACITY_ENTRIES`, `TCDC_CAPACITY_MEDIA_BYTES`, `TCDC_CAPACITY_WARN_PERCENT`, `TCDC_CAPACITY_CRITICAL_PERCENT`, `TCDC_CAPACITY_RESTRICT_PERCENT` (warn < critical < restrict ≤ 100), `TCDC_CAPACITY_BUSINESS_MEDIA_PERCENT`, `TCDC_CAPACITY_DATABASE_BYTES`, `TCDC_CAPACITY_MEDIA_DB_SHARE_PERCENT`. Unset values use the Owner defaults. They are not written to the committed deployment contract, so the deployed defaults are the approved ones.

## R03B update — media custody and the D1 operational ceiling (Owner-approved direction)
* **New binary media is canonical in R2** (content-addressed private object; key = SHA-256 over namespace, business and image digest). D1 keeps only the metadata row (placeholder `png` of 1 byte) and `product_media_r2` (object key + exact size). The upload writes R2 first, reads it back and verifies size, digest and PNG structure, then commits the D1 rows atomically; a failed D1 commit leaves only an unreferenced private object that is never served.
* **Reads** go through the existing tenant/publication ACL in D1; an R2-held picture fails closed (503) if the object is missing, resized or altered. Duplicated products share the immutable object by reference; cleanup deletes an object only when no row references its key.
* **Ceilings:** `media_bytes` = 2 GB aggregate (D1 + R2) as approved. The **D1 operational ceiling is 350 MB** (`TCDC_CAPACITY_DATABASE_BYTES`, default 367,001,600). D1-resident media (every image created before R2 custody, or when no R2 binding exists) is limited to 70 % of it (`d1_media_bytes`, atomic). New profile/product/picture creation is refused once the observed D1 size reaches 95 % of the ceiling (advisory, fail-open when the size is unknown; reads, orders, archival and cleanup never call it).
* **Rollback switch:** `TCDC_MEDIA_STORE=d1` makes new uploads D1-canonical again; existing R2 objects stay readable.
* **Existing media custody (inspected):** production has 0 profiles and no media; staging holds synthetic data only. All existing images are D1-canonical and remain so; no transfer is required, nothing is deleted and no D1 bytes are rewritten (rows are immutable by trigger). A bulk D1→R2 transfer would need a separate reviewed tool (checksum-verified, idempotent, delete only after verification) and is not part of this release.
* **Backup/recovery:** the D1 export contains R2-media metadata only. R2 objects are not in the SQL export; recovery of those pictures relies on R2 itself (no versioned copy exists). Pilot decision for the Owner: periodic `wrangler r2 object get` export of the bucket, or accept re-upload by merchants. The offline restore rehearsal skips placeholder rows.
* **R2 allowance:** the free tier (10 GB-month, 1 M Class A, 10 M Class B per month, checked 2026-12-27) comfortably covers 2 GB; operations are metered per account and shared with other INFINICUS buckets.

## Reconciliation with Cloudflare allowances (checked against the official documentation on 2026-12-27; re-check before release)
| Allowance (Workers Free) | Value | Consequence for TCDC |
|---|---|---|
| D1 rows read | 5,000,000 / day, **per account** | shared with every INFINICUS database; queries FAIL until 00:00 UTC once exceeded |
| D1 rows written | 100,000 / day, per account | same; each entry/profile creation writes several rows and index rows |
| D1 storage | 5 GB total per account; **500 MB per database** | operational ceiling set to 350 MB with headroom |
| D1 row/BLOB size | 2 MB | images are limited to 512 KiB (compatible) |
| Workers requests | 100,000 / day, 10 ms CPU | per account |
| R2 | 10 GB-month, 1 M Class A, 10 M Class B per month | holds new media (2 GB ceiling) |

## Not a billing cap
Application counters cannot see other products' consumption in the shared account, cannot stop Workers request volume, and do not meter D1 rows read. Free-plan D1 queries stop on their own when the daily limits are exceeded (Cloudflare enforces this); the application then returns its existing `storage_unavailable` response. Owner actions: confirm the account plan, set Cloudflare billing/usage alerts, and review the dashboard usage of D1 rows read/written weekly during the pilot.

## Migration 0047 (not applied anywhere)
Creates `capacity_usage` (3 rows backfilled from current data) and 8 triggers; changes no existing data. Appended to the SQLite history, the PostgreSQL counterpart compiled and pinned, all acceptance pins moved 46 → 47. **Production still has 46 receipts**; the Worker with these changes must not be deployed before 0047 is applied (the code reads `capacity_usage`). The staging pipeline and `RELEASE.pin` for staging still describe the 43 → 46 release and need their own re-pin before any staging use of this code.
