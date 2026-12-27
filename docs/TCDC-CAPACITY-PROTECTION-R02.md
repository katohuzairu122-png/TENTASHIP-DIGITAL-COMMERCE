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

## Reconciliation with Cloudflare allowances (checked against the official documentation on 2026-12-27; re-check before release)
| Allowance (Workers Free) | Value | Consequence for TCDC |
|---|---|---|
| D1 rows read | 5,000,000 / day, **per account** | shared with every INFINICUS database; queries FAIL until 00:00 UTC once exceeded |
| D1 rows written | 100,000 / day, per account | same; each entry/profile creation writes several rows and index rows |
| D1 storage | 5 GB total per account; **500 MB per database** | **the 2 GB media ceiling cannot be honoured in D1 on the Free plan** |
| D1 row/BLOB size | 2 MB | images are limited to 512 KiB (compatible) |
| Workers requests | 100,000 / day, 10 ms CPU | per account |
| R2 | 10 GB-month, 1 M Class A, 10 M Class B per month | the app keeps D1 canonical; R2 holds only the optional replica |

**Finding (decision needed):** media bytes are canonical in D1 (`product_media_objects.png`). On the Free plan a database is limited to 500 MB, so the configured 2 GB is capped at an *effective* ceiling of 70 % of `TCDC_CAPACITY_DATABASE_BYTES` (default 500 MiB, i.e. 350 MiB). The snapshot reports both. Honouring 2 GB needs either a Workers Paid plan (10 GB database, but that is a paid subscription and violates USD 0) or moving canonical media custody to R2 (a separate, reviewed design with new tests and migration). Neither is done here. Total database size is monitored (via `meta.size_after`) but not enforced per write.

## Not a billing cap
Application counters cannot see other products' consumption in the shared account, cannot stop Workers request volume, and do not meter D1 rows read. Free-plan D1 queries stop on their own when the daily limits are exceeded (Cloudflare enforces this); the application then returns its existing `storage_unavailable` response. Owner actions: confirm the account plan, set Cloudflare billing/usage alerts, and review the dashboard usage of D1 rows read/written weekly during the pilot.

## Migration 0047 (not applied anywhere)
Creates `capacity_usage` (3 rows backfilled from current data) and 8 triggers; changes no existing data. Appended to the SQLite history, the PostgreSQL counterpart compiled and pinned, all acceptance pins moved 46 → 47. **Production still has 46 receipts**; the Worker with these changes must not be deployed before 0047 is applied (the code reads `capacity_usage`). The staging pipeline and `RELEASE.pin` for staging still describe the 43 → 46 release and need their own re-pin before any staging use of this code.
