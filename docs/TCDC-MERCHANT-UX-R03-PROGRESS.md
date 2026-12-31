# TCDC-MERCHANT-UX-R03 — progress register (provisional, local; nothing deployed)

Branch `claude/merchant-ux-r03-d-n` continues `chatgpt/tcdc-merchant-ux-r03` (R03A–R03C partial, by another session). No migration was added; 0001–0049 are unchanged.

| Block | Status | Evidence |
|---|---|---|
| R03A loading animation | Implemented by the prior session (commit 91c44ff); not re-verified here | not run |
| R03B performance | PARTIAL (prior session: read deduplication, parallel reads, timing). No before/after measurements recorded | NOT RUN |
| R03C navigation | PARTIAL (prior session: Discover tab, workspace history). Breadcrumbs, single Account/My businesses/Sign out placement not finished | NOT RUN |
| R03D account settings | IMPLEMENTED — VALIDATION PENDING. `PUT /api/v1/pcom/account` (name, declared phone) + Account card. The account record already pre-fills new businesses; each business keeps its own identity, currency, locations and catalogues | `account-profile.test.mjs` PASS (2 tests), `route-audit.test.mjs` PASS |
| R03E editable profiles | PARTIAL. Owner-only audited business rename (`PUT /businesses/{id}/pcom/name`, no review restart). Contact and opening hours editors already existed; workspace change already existed. **Description and branding fields do not exist and need a new migration (0050) plus coordinated staging pipeline re-pin: Owner decision** | `account-profile.test.mjs` PASS |
| R03F catalogue cards | IMPLEMENTED — VALIDATION PENDING. One card per catalogue (View catalogue, Add product, Manage); rename and archive moved into Manage (archive needs a second confirmation and is refused for the only catalogue); "All catalogues" returns to the cards. Works while a business is under review (no review gate on these actions). **Reordering is NOT implemented: the server keeps no catalogue order; it needs an Owner-approved migration.** Single-catalogue businesses keep the direct product list. | `scripts/r03f_catalogue_cards_browser.py` PASS at 375 and 1280 px (Chromium, Python fallback server); B03 mobile script and unit test PASS; Worker route `PATCH`/`archive` unchanged |
| R03G–R03N | NOT STARTED | — |

Browser, Android, WebKit and accessibility acceptance: NOT RUN. Production unchanged.
