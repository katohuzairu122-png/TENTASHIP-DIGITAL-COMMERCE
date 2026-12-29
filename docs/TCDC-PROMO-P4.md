# TCDC-PROMO-P4 — Discovery promotions interface

## Scope
Completes P1–P3 without a migration or additional asset. A named-MFA operator can manage promotions in `/platform`; the public `/discover` page has a Featured section below search and above categories, hidden when there is no live content. Discovery search and merchant approvals are independent.

- Upload PNG (max 512 KiB, max 1600 pixels) or H.264 MP4 (max 2 MiB and 30 seconds); video requires a PNG poster. Accessibility description is required. Existing media can be reused. Video uses native controls, no autoplay, and a poster-only fallback on playback error; use silent explanatory clips or include equivalent text in the body (no caption-track upload in this block).
- Save a draft, preview privately, edit a draft, publish, withdraw, or permanently archive. All changes use the existing server validation, current revision and reason. No delete, external links, scheduling, paid placements or tenant access.
- `GET /api/v1/public/promotions` returns at most five published promotions in position/creation/id order; no-store, bounded public fields, same-origin URLs. No drafts, archived items, account identity, audit details, storage keys or hashes. Other methods and query parameters rejected.
- Featured content is rebuilt on page load, browser return or visibility return. Search continues if the optional section is unavailable. P3 public bytes are checked against published references on every server read; a browser may retain cached media bytes for up to 60 seconds. Withdrawing one promotion does not remove shared media from another live promotion.
- Private preview fetches with the existing named bearer credential, keeps it out of URLs, and uses a short-lived blob URL revoked when the preview is replaced, edited or cleared. The platform page CSP permits blobs only for image/media sources; other pages and CSP directives are unchanged.

## Acceptance
1. In staging sign into `/platform` with the existing institutional operator and MFA. Confirm other roles cannot manage promotions.
2. Open Discovery promotions. Upload a small synthetic PNG with alt text, create a draft titled "Staging promotion test", destination Discover, position 1 and reason. Preview; confirm it is not present on `/discover`.
3. Publish with reason; open/refresh `/discover` in a separate tab under Cloudflare Access. Check Featured, image, text and internal button, then withdraw with reason. Refresh Discover: the card is gone. If no other live promotions remain, the section is hidden.
4. Repeat with an allowed short MP4 and posted PNG poster, confirming native controls and no autoplay. Withdraw; archive synthetic drafts if desired (media remains retained).
5. Confirm existing promotions, businesses, approvals, Access, email, MFA and tenant records are unchanged. No production dispatch.

## Validation/release
Added synthetic real Worker/D1/R2 public lifecycle coverage and opt-in browser acceptance in `promotion-media.test.mjs`. Run existing full CI, including the browser case with `TCDC_D1_BROWSER=1`. A successful source CI is not a release or live acceptance. Build a reproducible release package at reviewed source, update staging source and bundle pins in a pins-only PR, and use the existing protected staging workflow, with Owner review. No migrations beyond 0049, no asset-count change, and no production configuration or deployment changes.
