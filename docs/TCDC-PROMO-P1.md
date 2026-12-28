# TCDC-PROMO-P1 — Platform promotions: schema (migration 0048)

Status: IMPLEMENTED — VALIDATION PENDING (schema only; no API, no upload, no public strip, nothing deployed).
Owner decisions (2026-12-28): content = image or short video + title + short text + one internal-page button; only a named-MFA
institutional operator publishes; a "Featured" strip on the discovery page with at most 5 live; no start/end dates yet.

## Scope of this block
Only `migrations/0048_promotions.sql` (and its pinned PostgreSQL counterpart). No Worker route, no UI, no media handling.

## Model
| Table | Purpose |
|---|---|
| `promotion_media` | Immutable metadata for one image (`image/png`) or video (`video/mp4`): size ≤ 2 MiB, ≤ 30 s, alt text 1–200 chars, content-addressed private R2 key (bytes are NOT in D1). Never updated or deleted. At most 60 rows. |
| `promotions` | Title ≤ 80, text ≤ 240, button label ≤ 30, internal `target_path`, media, optional poster, position, `draft/published/archived`, revision. |
| `promotion_events` | Append-only history (create, edit, publish, withdraw, archive) with the acting institutional account. |

## Guarantees enforced by the database itself
- At most **5** published promotions (insert and publish are both guarded).
- A video needs an **image poster**; an image cannot have one.
- The button target must start with `/`, and its second character cannot be `/` or a backslash, so an external host is impossible; no `:` and no spaces.
- Revisions advance by exactly one; **archived is final**; promotions and media are never deleted; events are append-only.
- Every row records an institutional account (FK) — attribution is mandatory.

## Not in this block (see roadmap)
P2 admin API (named-MFA operator, revision-checked), P3 upload and serving (image re-encode, MP4 container check, R2 write + read-back, same-origin
serving with `nosniff`), P4 public Featured strip + admin form on `/platform`. Promotion media bytes are not counted in `capacity_usage` yet.

## Validation evidence
`tests/test_promotions_schema.py` (7 tests, SQLite); the same rules checked on a throwaway local PostgreSQL 16 (all 48 counterparts applied, 15 refusals confirmed).
Migrations 0001–0047 and their PostgreSQL counterparts are byte-identical; the compiler `--check` passes.

## Release note
The staging and production pipelines are pinned to 47 receipts and to 0047. **0048 must not reach a release until the pipelines are re-pinned together**
(ledger 47 → 48, new migration hash, new source and bundle pins) and it has been applied and accepted on staging first. This block does not do that.
