# Business Link R02 — final hardening (provisional; local; nothing deployed)

Continues PR #174 (merged). No migration is added (0001–0052 unchanged; 0052 is the last). Production NO-GO. No merge, migration application, notification activation or deployment was performed.

## 1. Follower eligibility (defect found and fixed)
* A new follow now uses the **same predicate as the public personal storefront** (`PUBLIC_PERSONAL_STOREFRONT`, exported from `catalogue-authoring-d1.mjs` and used by `followers-d1.mjs`): bound storefront, catalogue published with a live version, profile `publication=1`, product guard / no restore quarantine. Before, it only asked "any published catalogue", so a suspended (`publication=0`) or unbound business still accepted follows.
* Revocation, withdrawal, suspension and quarantine stop new follows immediately (409 `follow_unavailable`, or 503 fail-closed under quarantine). An existing key is not re-confirmed while the page is unavailable. **Unfollow is never gated**: the holder of the key can always remove the record.
* Parity is tested state by state against `publicPersonalCatalogue` (unpublished/unbound, live, suspended, withdrawn, quarantined).

## 2. Interrupted requests, browser storage, the identifier
**The pseudonymous identifier.** The browser makes 32 random bytes (`crypto.getRandomValues`) and keeps them in `localStorage` (`tcdc.follow.<business id>`). The server stores only `SHA-256('follow:' + key)` with the business id and a creation time. It is not derived from any person, device or network attribute; the key is per business (one random key for each business a browser follows), so two businesses cannot link one browser; the hash cannot be reversed to a person; and it is not a login. Whoever holds the key (anyone using that browser profile) can remove the record; nobody else can, including the business.

**Repair.**
* The key is written **and read back before the request is sent**, and the same key is reused for every retry. An interrupted request (lost response, network failure) cannot create a record whose key is lost.
* Server side, the insert is conditional (`NOT EXISTS`), so retries never duplicate or rewrite a record and the retry of an existing key succeeds even at the cap.
* If the browser cannot keep the key (storage disabled or full), **following is refused with a plain message and nothing is sent**, rather than creating a record nobody could remove.
* A `pending` key persists after a failed attempt so the next click resends it; after success it is `on`; after a confirmed unfollow it is deleted. If the unfollow request fails the key is kept and the button stays "Following".

**Historical retention options (superseded by the approved 24-month local candidate; see [follower expiry](TCDC-BUSINESS-LINK-R02-FOLLOWER-EXPIRY.md)).** Today a record lives until its holder removes it. Options, with a recommendation:

| Option | Effect | Cost |
|---|---|---|
| A. Holder removal only (current) | Records can outlive the browser key; abandoned hashes accumulate (bounded at 100,000 per business) | none |
| **B. Expire 24 months after creation (recommended)** | A bounded, scheduled, audited purge (`created_at` is immutable, so expiry = creation + 24 months); the details dialog says so | needs a scheduled job and an append-only purge audit; both need authorization |
| C. Delete on business deletion only | Aligns with erasure of a closed business | no time bound |

The local implementation now follows option B for logical expiry and explicit renewal; physical cleanup remains unauthorized. The feature stays inside restricted staging with synthetic data; it cannot reach production because the production pipeline refuses migration 0052 (see `docs/TCDC-STAGING-REPIN-52.md`).

## 3. Cap, idempotency, concurrency, isolation, limits (`followers-hardening.test.mjs`)
* **Defect found:** `INSERT OR IGNORE` does not protect a retry at the cap: the `BEFORE INSERT` cap trigger (`RAISE(ABORT)`) fires first, so an existing follower retrying at 100,000 would have been refused (reproduced in SQLite). The statement is now `INSERT … WHERE NOT EXISTS(existing) AND eligible`; the trigger stays the atomic ceiling for concurrent new keys. New error `follower_limit` → 409.
* Tested with a real 99,999-row table: six concurrent new keys → exactly one 201 and five 409 `follower_limit`; an existing key retrying at capacity → 201; a new key at capacity → 409; unfollow frees a slot.
* Same key five times concurrently → one record, `created_at` never rewritten; unfollow twice → 200 both times.
* Tenant isolation: a follow on A leaves B untouched; removal under B does not remove A; owner A cannot read B's count and vice versa (404), anonymous 401; stored rows never hold the raw key.
* Rate limit: per-origin bucket shared by follow and unfollow (30 per window) → 429.

## 4. Table-code ordering (merchant-enabled; approved by the Owner's instruction of this task)
Reuses the **existing personal-storefront collection checkout**; adds table context only. No new order family, table, consent, payment, auth or inventory logic.

| Step (UWS-05) | Implementation |
|---|---|
| START | Customer scans a table code → `/q/{code}`. The menu offers a basket **only if** the owner opted in. |
| INPUT | Basket (same keys as other menus) → `/q/{code}/basket` → `/q/{code}/checkout`. The table is carried in the address, never in a form field; the body has no qr field (extra fields are refused). |
| REVIEW | `POST /api/v1/public/pcom/q/{code}/quote` → server-priced total and the table label. **Nothing is created by reviewing.** |
| EXECUTE | Customer ticks the consent box (required) and presses Place order → `POST …/q/{code}/orders` → the existing `submit()` with `destination_kind='q'`, `destination_id=code`, `branch_id` = the table's branch, `context_label='Table: <branch> / <label>'`. Idempotent; the same private key with another table is `idempotency_conflict`. |
| FINISH | Confirmation names the table, Back to menu returns to the table menu, the receipt and private tracking keep the table; the merchant order card shows "Table: …". |

**Opt-in.** The owner ticks "Let customers order from table codes" in Business appearance (off by default; saved as `business_link.table_ordering` in the private draft design, revision-checked, owner-only). It travels in the **published snapshot**, so it takes effect only when the menu is published and is withdrawn by unpublishing. Collection checkout and ordering must also be enabled by the merchant. Payment stays offline: the only mode is "bring it to my table, I pay cash".

**Guards, each re-checked inside the order write:** active table code with a branch of this business and catalogue; catalogue published at the quoted version with the same snapshot bytes; profile publication on; business derived from the code (a table code can never create an order for another business); collection checkout on at the consented settings revision. A code is a public hint: it proves neither presence at the table nor identity, and grants no authority.

**Not included:** delivery or payment on table orders, per-table sessions, staff/kitchen privileges, a table-bill or split-payment feature, stock hold on submission. Merchant acceptance uses the existing transitions.

## 5. Evidence (local, synthetic)
See the PR description and `docs/TCDC-BUSINESS-LINK-R02-FOLLOWERS-BRAND.md`. Commands and results are listed in the completion report; browser acceptance is local synthetic Chromium/Firefox/WebKit only (no physical device, no WCAG certification, fr/ar unreviewed).
