# TCDC-PROMO-P3 — Promotion media upload and serving

Status: IMPLEMENTED — VALIDATION PENDING (Worker API only; no UI, nothing deployed). Builds on 0048 (P1) and the promotions API (P2).

## Routes
| Route | Authority | Purpose |
|---|---|---|
| `POST /api/v1/platform/promotion-media` `{kind,alt,base64}` | named-MFA operator (`pcom.write`) | Upload an image or video (201). Identical bytes return the existing object (`reused:true`; first alt text kept). |
| `GET /api/v1/platform/promotion-media` | operator | List up to 60 stored objects with `in_use` counts. |
| `GET /api/v1/platform/promotion-media/{id}` | operator | Preview any object, `no-store`. |
| `GET /promo-media/{id}` | public | Bytes only while a **published** promotion uses the object (media or poster); otherwise 404. |

## Rules
- **Image**: PNG, 8-bit RGB/RGBA, non-interlaced, at most 1600 px a side and 512 KiB; re-encoded to a canonical PNG (all ancillary chunks and metadata removed) with the existing integrity checks.
- **Video**: MP4 (brands isom/iso2/mp41/mp42/avc1/M4V/dash), at most 2 MiB and 30 s; one H.264 (`avc1`/`avc3`) video track, at most one AAC (`mp4a`) track; non-fragmented, one `moov`, every data reference inside the file, 32-bit boxes, bounded walk, width/height 1..4096. A video still needs an image poster to be attached (schema rule).
- Alt text 1..200 characters, required, immutable.
- Bytes live only in private R2 under a content-addressed key (`SHA-256` over namespace and digest, distinct from business media). The object is written and **read back (size and digest) before the metadata row is created**; a refused upload (limit of 60 objects) writes no object.
- Every read re-verifies size and digest and re-checks authority after the storage round trip; a missing or altered object is a 503 `media_unavailable`, never served.
- Responses: `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Accept-Ranges: bytes`; single-range 206 / 416 support so browsers can play and seek video. Public cache is `max-age=60`, so a withdrawn promotion's media can linger in a browser for up to a minute.
- Each upload writes a `platform_events` row (`promotion.media.upload`, attributed to the operator).

## Limits to know
- Structural validation is **not decoding**: it proves the container is bounded and self-contained, not that the stream plays. Malformed streams can only fail to play (sandboxed, same-origin, `nosniff`).
- Promotion media bytes are not counted in `capacity_usage` (60 objects x 2 MiB at most = 120 MiB of R2).
- No object deletion: unused objects remain (cap of 60). Reclamation would need an Owner-approved design.
- R2 objects are not in D1 exports (same custody note as product media).
- The owner's reference clip (1280x720, 21 s, 464 KB, H.264) passes the inspector (checked locally; the file is not committed).

## Not in this block
P4 public Featured strip and the `/platform` admin form; pipeline re-pin for 0048.

## Evidence
`cloudflare/rehearsal/promotion-media.test.mjs` (6 tests, real route table, D1 and R2 via Miniflare).
