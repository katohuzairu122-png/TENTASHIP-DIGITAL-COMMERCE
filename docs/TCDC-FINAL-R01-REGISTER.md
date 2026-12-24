# TCDC-FINAL-R01A–H — Development register and specification reconciliation

Branch `claude/tcdc-final-mvp-completion` (PR #82). Staging is **not** changed. Production NO-GO. Payments, billing and advanced integrations remain deferred.
Migrations 0001–0042 unchanged; **0043 added** (genuinely needed: durable, immutable free-onboarding policy and grants that the server can enforce).

| Stage | Requirement | Status | Evidence / location |
|---|---|---|---|
| R01A | Explicit, configurable free-onboarding entitlement; no card, price or payment; classification independent; server enforced | IMPLEMENTED | `migrations/0043_free_onboarding.sql`; `free-gates-d1.mjs`, `free-onboarding-d1.mjs`; operator route `/api/v1/platform/free-onboarding`; `free-onboarding.test.mjs` |
| R01A | No unassigned-tenant loophole | IMPLEMENTED (Worker) | an enrolled profile needs an operator tier above *display* or an active grant under an enabled policy; grants are created by trigger on every profile insert; legacy tenants without a profile keep local compatibility only |
| R01A | Publication approval unchanged | PRESERVED | UAT-02 tests (20/20 browser checks) |
| R01B | Compact business selection, activity-specific dashboards, picture-first short product form, advanced collapsed, settings organised | IMPLEMENTED | `pcom-identity.js` (`renderSettings`, activity-aware Home); browser checks at 320/360/390/1280 |
| R01B | Desktop width overflow from the hidden file input | FIXED | `merchant.css` (document was 1400px at 1280) |
| R01C | Unified inbox over existing records, filters, unread alerts kept | IMPLEMENTED | `renderInbox` (Messages tab; quotations, bookings, questions, new orders; replies use the existing request message thread). No new store; no e-mail/SMS/push |
| R01C | Persistent customer navigation | VERIFIED by existing tests | `tests/test_rfinal_shell.py`, `customer-shell.js` |
| R01D | Approval status, correction instructions, resubmission | IMPLEMENTED | `publicationPanel` shows the note, explanatory text and **Resubmit** labels; `publication-governance.test.mjs` (corrections → resubmission → approval) |
| R01D | Reversible per-product menu visibility, archive/restore, history kept | PREVIOUSLY IMPLEMENTED, re-verified | uat02 browser acceptance |
| R01E | Owner-authorized GitHub Actions staging deployment | IMPLEMENTED, NEVER RUN | `.github/workflows/staging-deploy.yml`, `scripts/staging-deploy/`, `docs/TCDC-STAGING-DEPLOY-WORKFLOW.md`; 16 offline tests |
| R01E | Git Bash fallback | UPDATED for 0042 → 0043 | `scripts/staging-exec-final/` |
| R01F | Administrator readiness | DOCUMENTED | `docs/TCDC-FINAL-R01F-ADMIN-READINESS.md`; password rotation required |
| R01G | Validation | see completion report | |
| R01H | Release preparation | see completion report | |

## Known gaps (declared)
- **Python fallback server (`tcdc/app.py`) is not updated for free-onboarding enforcement**; it is a local fallback, not the staging runtime.
- No physical Android device, WCAG audit or native-language review. French and Arabic strings are unreviewed.
- Hosted workflow execution against real Cloudflare and Environment gating are unverified until the Owner runs them.
- The free policy limits (default 50 listings, orders and requests allowed) are provisional operator-configurable settings, not commercial plans. OD-05 stays open.
- Customer messaging is in-app only; external delivery is deferred.

## Remaining Owner actions
1. Rotate the exposed staging password. 2. Configure the `staging` Environment, three secrets and the baseline variable. 3. Review and merge PR #82; then the pins-only change. 4. Run the workflow `verify-only`, then `deploy`. 5. Deploy-time administrator provisioning per R01F. 6. Owner visual acceptance on a real phone. 7. Decide OD-05 before any paid plan.
