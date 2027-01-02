# BUSINESS-LINK-R01 — final consolidation and validation (provisional; nothing deployed)

Branch `claude/business-link-r01-integration`, on top of `main` f99abdd. No migration (0001–0051 unchanged). No production, staging or shared-database action.

## What is in the branch
- Business Link R01 candidate (appearance, gallery, updates, QR and marketing materials, PDF pack, insights), merged with the table/product QR work. One QR surface (`GET /qr/{q}/print`); the earlier `/svg` route and card were removed.
- Merchant navigation: inside an open business the bar (My businesses, Account, Sign out) is hidden; the same controls are under More → Account. The bar stays on the business list and the account screen.
- Defects found by real-browser runs and fixed: table QR creation read `/branches` (no such Worker route) → `/pcom/locations`; an expired session inside a business showed "This section could not load" instead of returning to sign-in (business routes answer 404 to unknown sessions by design; the UI now confirms the session with `/auth/session/status` before blaming the section, keeps the "session ended" message, and does not clear it).
- Acceptance scripts use one `summon()` helper (`scripts/onboarding_helpers.py`); the legacy `/merchant` console scripts (`batch07`, `batch13`) are unchanged because that console has its own Sign out.

## UWS-05 check (navigation and QR workflows only; other workflows remain NOT VERIFIED)
| Step | Evidence |
|---|---|
| START | More → Account rows; bar on list/account screens (`nav-controls-browser`, `nav_controls_browser.py`) |
| INPUT | account/QR forms unchanged (QR type, label, location validated server-side) |
| REVIEW | request form asks "Submit this request?" (dialog accepted in `com_mvp_release_browser.py`) |
| EXECUTE | Sign out double-activation is harmless; server session is revoked (row count 0) |
| FINISH AND RETURN | sign-in screen after sign-out; reload does not resume; expiry returns to sign-in with a plain message; My businesses returns to the list |
Cancellation of the confirm dialog was not separately automated (NOT RUN).

## Not claimed
Hosted results (see the PR), physical-device, WCAG, native fr/ar review, visual acceptance against the approved illustrations (human comparison required), followers, standalone logo/cover upload, analytics definitions. Pre-existing failures on untouched `main`: `scripts/uat02_acceptance.py` (stale publishing assertion), `scripts/pcom_b03_browser.py` (stale expectation), `scripts/direct02_acceptance.py` (screenshot times out waiting for fonts in this offline container). None is in CI. Production NO-GO.
