# CF-06B closure / CF-06C-01 — bounded D1 transaction integrity

Baseline: PR #39 head 7cfeeea722c72731d6cb33c6c8a7acc6ebca0840 passed all eight
hosted workflows, including D1 run 50334798306 and browser run 50334798465.

Adds branch/item expiry reconciliation with immutable per-batch event witnesses,
internal reserve/release/consume/history HTTP routes, and non-checkout unstarted
order compensation using the original allocation receipt. Compensation rejects
financial activity, recounts, missing or mismatched evidence and stale revisions.
Commercial holds cannot be consumed/released through internal inventory routes.
Expiry preserves the confirmed request and immutable consent, but marks its hold
expired. Tests exercise concurrent sweep/consume/compensation, duplicate requests,
forced rollback and recount rejection against original-schema D1.

Scope: isolated Miniflare, not remote distributed load certification. Pending
hosted validation. Product reservation conversion, returned-delivery compensation,
scheduled expiry service identity and retry/lease policy, cross-isolate load,
full Worker composition, storage, legal and release gates remain open. No
historical migration edits, production provisioning, merge or deployment.
