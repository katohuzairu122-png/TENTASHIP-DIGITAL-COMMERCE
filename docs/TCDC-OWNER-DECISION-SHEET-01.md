# TCDC — Owner decision sheet 01 (updated with the Owner's recorded decisions of 2026-12-27)

Source of the decisions: Owner comment on issue #104 (2026-12-27) and the Owner's comment on PR #103. Decisions are recorded here as given; **recording a decision is not evidence of technical completion and activates nothing.** Production remains NO-GO; all acceptance and security gates are preserved. No paid service or quota overage is authorized.

| ID | Owner decision (recorded) | Status | Still open / consequence |
|---|---|---|---|
| OD-01 Stack | Prior authorization: Cloudflare infrastructure (Workers, D1, R2, Access); GitHub Actions primary CI | DECIDED (prior) | A signed ratification record is still not located; PostgreSQL stays rehearsal-only |
| OD-02 Budget / region | USD 0 monthly infrastructure budget; automatic Cloudflare placement subject to privacy requirements | DECIDED | Everything must fit free tiers. Alerts and a hard stop before any paid usage are needed; any overage is unauthorized. Placement must be reviewed against privacy requirements (OD-07) |
| OD-03 Pilot industries | All supported industries | DECIDED | Presets are only synthetic-tested; the pilot must be controlled (OD-08) |
| OD-04 Domain | Prior authorization: tentaship.com | DECIDED (prior) | **Conflict to resolve:** the production Worker and Access policy are built for `tentaship.uk`; project rules also said `tentaship.com` must stay untouched. No DNS, route, Access or Worker change for tentaship.com is made or implied. A new, separately recorded release action is needed |
| OD-05 Plans / listings | Free onboarding; unlimited listings subject to infrastructure capacity | DECIDED | The live policy limit is currently 50: raising it to "unlimited" is an operator policy change, not done. Capacity guards stay; with USD 0 budget a cap tied to free-tier limits is required |
| OD-06 Payments | Prior authorization: offline payments only | DECIDED (prior) | No online payment provider; legal review of offline receipts wording still pending |
| OD-07 Privacy / support / retention | In-app and email support; review the existing retention policy and retain where compliant | PARTIAL | A support email address, specific retention compliance review and legal text review are **OWNER APPROVAL REQUIRED**; the Help page stays DRAFT |
| OD-08 Release | Controlled merchant pilot | PARTIAL | Release targets, named pilot cohort, rollback authority and the pilot size are **OWNER APPROVAL REQUIRED** |

## Items the Owner states still need resolution
1. Email support address (and sender configuration; email delivery is not activated and may need paid quota: confirm free-tier use only).
2. Verification-badge criteria (proposal in `TCDC-FINAL-CLOSURE-01.md`).
3. Specific retention compliance outcomes.
4. Release targets.

## Preserved gates (unchanged)
Merchant MFA mandatory; owner-only Access stays until a separate recorded release action; no payment or subscription activation; no unauthorized production migration or data reset; no rollback below the MFA baseline; staging acceptance, device/accessibility acceptance, translation and legal reviews and independent security review remain open.

## Your actions (not decisions of design)
1. Run `docs/TCDC-STAGING-ACCEPTANCE-03-CHECKLIST.md` and send PASS/FAIL. 2. Rotate the exposed staging password. 3. Confirm the domain direction (tentaship.com vs tentaship.uk). 4. Provide the support email address. 5. Arrange French/Arabic, legal and device/accessibility reviews.
