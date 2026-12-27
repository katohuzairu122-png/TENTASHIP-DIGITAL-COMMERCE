# TCDC — Owner decision sheet 01 (one page, recommendations are proposals, not approvals)

Date 2026-12-27. Baseline: main after PR #101; staging Worker c58c41a9; ledger 46. Source: `NEW-TDC-06-RB-OD-RECONCILIATION.md`. **Nothing here is approved until you record it.** Production NO-GO.

| ID | Decision needed | Options | Recommendation | Unblocks |
|---|---|---|---|---|
| OD-01 | Ratify stack and repository | A: Cloudflare Workers/D1/R2, private GitHub, GitHub Actions (current, directed). B: PostgreSQL candidate (older proposal) | A; record it as signed and retire the PostgreSQL proposal as rehearsal only | RB-01 |
| OD-02 | Providers, monthly budget cap, region | Set a cap and a D1/R2 region, or stay on staging only | Set a small monthly cap with an alert at 70%, and name the region | RB-01, RB-13 |
| OD-03 | Pilot industries | Name 1–2 (for example restaurant, salon) | Pick the 2 you can onboard in person | RB-08 |
| OD-04 | Production domain | `tentaship.uk` restricted first | Approve `tentaship.uk` in restricted mode only (no public onboarding) | RB-01 |
| OD-05 | Plans and prices | Free only, or paid tiers later | Keep free onboarding; defer prices; decide the 50-listing limit (raise, lower or keep) | RB-09 |
| OD-06 | Payments and jurisdictions | Stay offline cash only, or pick a provider and country | Stay offline; revisit after the pilot | RB-06 |
| OD-07 | Privacy, retention, support access | Retention periods, who may view merchant data, support channel | Pick a support channel and a retention period per record class; get legal review | RB-11 |
| OD-08 | Release conditions and targets | Define pilot success, uptime and rollback rules | Pilot with named merchants, daily backup, forward-fix rollback | RB-13 |

## Also needed from you (not decisions of design)
1. Run `docs/TCDC-STAGING-ACCEPTANCE-03-CHECKLIST.md` and send PASS/FAIL.
2. Rotate the exposed staging password.
3. Choose the verification-badge criteria and the support contact channel.
4. Arrange native-speaker review (fr, ar) and legal review of the help text.
5. Arrange real-device and accessibility testing.

## Stay deferred unless you say otherwise
Capacity-group scheduling, mobile service mode, merchant SSO, online payments, public onboarding, live email, integrations.

## How to record a decision
Reply with the ID and the option. I will record it in the register with the date and your wording; I will not infer approval from silence or from passing tests.
