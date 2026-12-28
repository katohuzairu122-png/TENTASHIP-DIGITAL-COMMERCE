# TCDC-PROMO-P2 — Administrator promotions API

Status: IMPLEMENTED — VALIDATION PENDING (Worker API only; no upload, no public strip, nothing deployed). Builds on migration 0048 (P1).

## Authority
Named-MFA institutional **operator** only (`pcom.write`). Auditors, incident responders, privacy and audit reviewers, merchant sessions and anonymous callers are refused (403 / 401) and nothing is written.
Authority is resolved first and re-checked inside every D1 batch. Note: the Worker decodes the request body before any handler, so a malformed body is a 400 before authority is evaluated (existing behaviour for all platform routes).

## Routes (`/api/v1/platform/promotions`)
| Method and path | Purpose |
|---|---|
| `GET /` | List all promotions (max 200) with `live` count and `live_limit` (5). |
| `POST /` | Create a **draft** (201). Body: `title` (1–80), `body` (0–240), `button_label` (1–30), `target_path`, `media_id`, `poster_id?`, `position` (1–99), `reason` (1–120). |
| `GET /{id}` | One promotion with its event history. |
| `PUT /{id}` | Complete replacement of a **draft**; needs `expected_revision`. A live promotion cannot be edited in place. |
| `POST /{id}/publish` | draft → published (`expected_revision`, `reason`). |
| `POST /{id}/withdraw` | published → draft. |
| `POST /{id}/archive` | draft or published → archived (final). |
There is no delete route. Responses never include storage keys or digests.

## Rules enforced
- `target_path` is an **internal destination from a fixed list** (`/discover`, `/help`, `/track-order`, `/track-request`, `/merchant/personal`) or a storefront (`/shop/{id}`, `/s/{alias}`); no query strings, no external URLs.
- Media must already exist (upload is block P3); a video needs an image poster; an image takes none.
- Every change is revision-checked (stale → 409 `promotion_unavailable_or_stale`); the sixth live promotion is refused (409 `promotion_live_limit`).
- Each change writes one attributed `promotion_events` row and one `platform_events` audit row in the same batch, once; replays change nothing.
- Validation errors are 400 `invalid_promotion`.

## Not in this block
P3 upload and serving (image re-encode, MP4 checks, R2 write and read-back); P4 public Featured strip and admin form on `/platform`; pipeline re-pin for 0048.

## Evidence
`cloudflare/rehearsal/promotions.test.mjs` (5 tests, real route table and D1): authorization matrix, create/read/list, validation, lifecycle incl. limit of five, audit trail.
