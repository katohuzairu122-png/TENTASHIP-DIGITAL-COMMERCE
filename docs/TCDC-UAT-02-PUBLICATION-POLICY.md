# TCDC-UAT-02 — Publication approval policy (Owner correction, 2026-12-23) — DESIGN ONLY, NOT IMPLEMENTED

Folded into TCDC-UAT-01/02 (no separate block). Supersedes any earlier proposed approval rules.

## Owner policy
Mandatory Tentaship administrative approval applies **only** to: (1) first business publication, (2) first complete menu publication,
(3) changing an approved business category. After initial approval, merchants manage products, pictures, descriptions, prices, stock,
availability, catalogues and ordinary operations alone, within the approved category. No mandatory review of single products or routine menu updates.
Preserve: product preview before posting; full-menu preview before submission/publication; a separate administration review console;
independent dashboards and tenant isolation; administrative suspension and content-moderation authority; review decision history and
merchant-visible approval status; existing security and commercial validation. Each business under a shared account is approved on its own.
A requested category change is not publicly effective until approved.

## Current implementation (verified by reading docs/PCOM-B01-CONTRACT.md; no code changed)
- `pcom_profiles` holds per-business local synthetic review flags (contact, identity, eligibility) and a `publication` capability set by the platform
  operator via `PUT /api/v1/platform/pcom/{id}`; history is append-only in `pcom_profile_events`. Publish is blocked when `publication=0`.
- Per business already: approval is not shared across businesses (matches the policy).
- Product/menu edits already need no review (matches the policy). Suspension = operator revoking `publication` (withdraws snapshots atomically).
## Gaps against the policy
1. No merchant submission step, immutable review snapshot, or decision record with reason (approve / corrections / reject) — operators only flip flags.
2. No distinction between first-menu approval and later republishing; today eligibility is one flag for all publishing.
3. **Conflict:** a change of `activity` today applies immediately and withdraws publication; the policy requires the old approved category to stay
   in force until the new one is approved (a pending category request).
4. No merchant-visible approval status and no administration review console UI (platform.html has no PCOM review screen).
5. UAT-01 "Save & publish" publishes directly; for a business or menu awaiting first approval it must become "Submit for review".

## Proposed design (needs Owner authorization; would add migration 0040 and PostgreSQL counterpart)
- `publication_reviews(id, business_id, kind IN first_business|first_menu|category_change, status IN pending|approved|corrections|rejected|withdrawn, snapshot JSON (immutable), requested_category, revision, created_at)` plus append-only `publication_review_events` (decision, reason, operator credential id).
- Merchant (owner/manager) submits; Worker derives tenant from the session, rejects duplicates while pending, snapshots the draft menu/profile.
- Approval of `first_business` and `first_menu` sets durable approval markers; later publish/republish need no review while the business is not suspended.
- `category_change` keeps the approved category effective until approved; approval applies the new activity atomically (existing material-change reset rules reviewed, not silently bypassed).
- Operator console (platform credential domain, operator vs auditor) lists pending submissions with the snapshot and records decisions; suspension stays the existing `publication` revoke.
- Merchant UI: status chip on the business card (Draft / Under review / Published / Corrections needed), Preview product, Preview full menu, then Submit/Publish.
- Tests: cross-tenant, stale snapshot, duplicate submit, approval of one business not approving another, category-change not effective until approval, routine edits not blocked.

Production NO-GO; no deployment authorized. Local synthetic review remains not real identity or legal approval.

> Update: implemented locally as migration 0040 — see `docs/TCDC-UAT-01-02-COMPLETION.md`.
