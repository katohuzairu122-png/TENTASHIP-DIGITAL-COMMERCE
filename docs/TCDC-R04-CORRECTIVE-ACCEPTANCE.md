# TCDC R04 — corrective acceptance, part 1

Status: source changes prepared; no deployment or live mutations. Base: 191ac0a567ff6141788194a2cbb86ca56db6155c.

## Observed on restricted staging (read-only, aggregated)
- 8 verified business badges; 0 businesses with publication eligibility or first-business approval.
- 1 pending first-business application whose submitted profile revision differs from the current revision. The existing approval guard correctly refuses approval of that stale submission. Return it for corrections; the merchant submits current details; the operator reviews that new snapshot.
- 2 published announcements and 1 draft. Existing records remain untouched in this part.
- 0 decision notices at preflight. Never backfill a decision that did not occur.

## Corrections
- R04A: shared loading CSS animates only surrounding dots; no scale/heartbeat on cart or bubble.
- R04B: merchant cards, Home and review panel carry the distinct authoritative verification and publication states. Admin verifies a badge separately; the first-business action must not imply the first menu can be published without its review.
- R04C: stale profile is indicated on the admin review, approve disabled while stale, corrections available. Live revision and named-MFA server guards unchanged. Friendly stale-review error.
- R04D: global Console/Governance switch, retained staging label, Dashboard navigation, top-only pull-down refresh, one sign-out action in Settings (authority activation still has a sign-out escape), incident description. Existing customer protection unchanged.
- R04E: admin audit uses readable labels and business name where available; technical IDs in details, history intact. On successful media creation but failed follow-up refresh show saved receipt and directions, not failed upload.
- R04F: announcement duration owner selected 24h, 3d, 7d (default), 14d, 30d; existing published announcements expire 7d from original publication. Requires additive durable schema and separately coordinated staging release pin. Not implemented in part 1.

## Required staging acceptance (after green CI and owner-authorized deployment)
1. For a verified private business see Verified and not approved for publication simultaneously on merchant and console. Revoking the badge is visible on refresh; neither grants/revokes publication by itself.
2. Inspect stale pending application; return for corrections with plain reason, merchant views notice and submits new snapshot, operator approves current submission, merchant sees approved and can submit first menu. Verify no unrelated business changes.
3. Verify first-menu approval and explicit merchant publication still required; no checkout/payment activation by badge or approval.
4. At 360px and desktop verify header switch, Dashboard, Home, Alerts, menu, Settings sign-out, native reload and pull-down; actor auth, role scopes and session revocation intact. Only inner dots orbit on all loaders; no movement once network work settles; reduced-motion preference disables movement.
5. Upload valid image and verify receipt, preview; simulate successful POST then unavailable list and confirm status says saved, no duplicate upload. Audit history contains human-readable action, timestamp where provided and expandable technical references. Verify no event removed.
6. Incident help explains purpose; no change to Customer protection actions or security settings.

Tests added to existing browser and D1 suites; local syntax validation only when runtime browser/Miniflare unavailable. No WCAG claim. No production change or release approval.

## Follow-up: R04A loading, R04B/C approval notification closure
- The first hosted check run (head fc27f01a) passed 12 of 13 checks; browser failed at the removed Refresh all button in the visual capture. Update the capture to wait on its actual approval queue. The console keeps pull-down/native refresh.
- Shared fetch wrappers now use 250 ms consistently and hide only when all foreground fetches settle (including failure/abort). Silent status checks do not pop up the logo. Local deterministic loader tests cover the real three wrappers and motion rules (7 cases).
- Dashboard Home starts all seven existing reads concurrently instead of three sequential waves; account-wide alerts and decisions also load concurrently. No caching of mutable approvals. Synthetic browser tests hold an overview response and check the other reads start, and verify admin workspace navigation incurs no additional reads. Timings printed by browser harness are synthetic click-to-visible timings, not live latency.
- The first-business approval action already writes the durable in-app decision through migration 0050's database trigger. Present the specific decision and next action, business name and per-person read status. The account-wide list shows decisions on sign-in/return; the open Home checks live review status on foreground return and once per minute, only while visible, signed in and idle. No email or SMS is added. Provider settings and migrations unchanged.
- In the verification workspace, clearly explain that the badge does not grant publication; open the approval centre directly. Merchant Home offers an owner-only submission/resubmission action when the authoritative API allows it. The admin confirmation describes the recorded notice.
- Add tests for real named-operator approval and merchant receipt/read, failed/stale/replayed approval creating no additional notice, tenant and business isolation, unchanged first-menu gate, actual merchant logo CSS and reduced motion, foreground decision refresh. Browser/D1 tests require hosted validation.
- Existing staged badges, businesses, reviews and approvals are not modified by this branch. If the old pending request changed after submission, return it for correction and review its new snapshot. Do not approve stale details. No production change.
