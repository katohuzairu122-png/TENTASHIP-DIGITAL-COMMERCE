# TCDC Business Link R02 — followers, standalone logo/cover, analytics definitions (provisional)

**Retention addendum:** see [approved 24-month local expiry candidate](TCDC-BUSINESS-LINK-R02-FOLLOWER-EXPIRY.md). Physical cleanup and release remain gated.

Owner decisions (2027-01-02): minimal opt-in followers; logo/cover reuse the media engine; analytics stay current counts only. Migration 0052 is appended (0001–0051 byte-identical).

## Followers (minimal opt-in)
- A visitor taps **Details → Follow this business**. The browser makes a random 32-byte key and keeps it in `localStorage` (`tcdc.follow.<business>`); the server stores only `SHA-256('follow:'+key)` per business (`business_followers`). No name, contact, account, IP or cookie is stored; nothing is ever sent to followers.
- Routes (Worker only): `POST /api/v1/public/followers` (follow, idempotent) and `/followers/remove`. The business must have a currently published menu and pass the global guard; public writes are rate limited per origin (30/window). A business holds at most 100,000 follower rows (trigger).
- Merchants (owner/manager) see an aggregate **Followers** count in Business insights. It counts browser keys, not people: one person can follow from several browsers; clearing browser data orphans a row that only a server-side removal could clear (none offered). Not a consent record for messaging; no notifications exist.
- UWS-05: START Details → INPUT none → REVIEW note "anonymous, stays on this browser" → EXECUTE button disabled while the request runs → FINISH text confirmation, button label flips to "Following. Tap to stop"; failure shows "This could not be saved. Try again."

## Standalone logo and cover
- Owner-only `POST /api/v1/businesses/{b}/catalogues/{k}/brand-image` `{expected_revision, role: logo|cover, base64}`. Same browser pipeline (`browserPhoto`), server re-encoding, size and capacity limits, R2 custody and audit as product pictures; stored as immutable image objects with the reserved entry ids `brand-logo` / `brand-cover`. The draft design records it in `business_link` and in a server-written `brand_images` key; the public renderer accepts a logo/cover outside the catalogue pictures only if it equals `brand_images`, so a forged design value is never rendered.
- The image is a private draft until the normal publication approval path publishes the menu. Migration 0052 (and the cleanup query) stop draft designs from losing referenced images to one-hour cleanup.
- Limits (PROPOSED): logo fitted to 512 px, cover to 1024 px, one of each per draft selection; earlier uploads are not reclaimed until unreferenced and older than one hour.

## Analytics definitions (shown in the panel)
- Window: 7 UTC calendar days including today. **QR requests** = successful GET requests to the business's QR destinations (repeat scans included). **Orders submitted** = submitted order requests created in the window (not payments, not attributed to QR). **Followers** = anonymous browser keys (current total, not windowed).
- Not measured: unique visitors, conversion rate, attribution, revenue, follower identity.

## Verification (local, synthetic)
- `cloudflare/rehearsal/followers-brand.test.mjs` (3 tests); updated migration-count expectations (`d1-runtime`, `recovery-d1`, `tests/test_ipt02_schema.py`, `tests/test_pcom_b06.py`); PostgreSQL counterpart `postgres_migrations/0052` compiled by the reviewed converter (one added reviewed statement) and manifest re-pinned.
- `scripts/business_link_browser.sh` extended (3 checks: logo stays private, follow persists per browser, follower count).

## Not done / still open
- Staging and production pipelines are NOT re-pinned for 0052 (`verify_release_package.py` lists it as SOURCE_ONLY); a coordinated re-pin and Owner authorization are required before 0052 can run anywhere. Production NO-GO.
- PostgreSQL 0052 has not been run on a server. fr/ar strings unreviewed. Human visual acceptance, physical-device and WCAG acceptance pending.


## Follow-up
Eligibility parity, retry repair, the cap fix, table-code ordering and the staging re-pin proposal for 0052 are in `docs/TCDC-BUSINESS-LINK-R02-HARDENING.md` and `docs/TCDC-STAGING-REPIN-52.md`. The statement above that the staging pipeline is not re-pinned is superseded for staging (source prepared, not executed); production is unchanged.
