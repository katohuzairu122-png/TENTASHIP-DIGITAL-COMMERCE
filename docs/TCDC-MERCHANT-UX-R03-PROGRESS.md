# TCDC-MERCHANT-UX-R03 — progress register (provisional, local; nothing deployed)

Branch `claude/merchant-ux-r03-d-n` continues `chatgpt/tcdc-merchant-ux-r03` (R03A–R03C partial, by another session). No migration was added; 0001–0049 are unchanged.

| Block | Status | Evidence |
|---|---|---|
| R03A loading animation | Implemented by the prior session (commit 91c44ff); not re-verified here | not run |
| R03B performance | PARTIAL (prior session: read deduplication, parallel reads, timing). No before/after measurements recorded | NOT RUN |
| R03C navigation | PARTIAL (prior session: Discover tab, workspace history). Breadcrumbs, single Account/My businesses/Sign out placement not finished | NOT RUN |
| R03D account settings | IMPLEMENTED — VALIDATION PENDING. `PUT /api/v1/pcom/account` (name, declared phone) + Account card. The account record already pre-fills new businesses; each business keeps its own identity, currency, locations and catalogues | `account-profile.test.mjs` PASS (2 tests), `route-audit.test.mjs` PASS |
| R03E editable profiles | PARTIAL. Owner-only audited business rename (`PUT /businesses/{id}/pcom/name`, no review restart). Contact and opening hours editors already existed; workspace change already existed. **Description and branding fields do not exist and need a new migration (0050) plus coordinated staging pipeline re-pin: Owner decision** | `account-profile.test.mjs` PASS |
| R03F–R03N | NOT STARTED | — |

Browser, Android, WebKit and accessibility acceptance: NOT RUN. Production unchanged.
