# TCDC-ADMIN-CONSOLE-OPERATIONS — operational navigation and feedback

Status: IMPLEMENTED, LOCAL SYNTHETIC UI VERIFIED, HOSTED AND LIVE ACCEPTANCE PENDING. Stacked after the P4 promotions implementation (PR #146).

Owner finding: the institutional control screen appears to present stale or inert buttons and is an excessively long page. Code inspection confirmed that lifecycle and health rows are reference-only, and the global result was placed in the access panel far from the operator's selected action. This change neither presumes every backend action is broken nor expands authority.

- Compact signed-in toolbar, persistent global action result, focused workspaces from task links and count links, with an All tools view. Individual operational sections: reviews, verification, governance, cases/reports, announcements, promotions, system controls, incidents, owner-only administrator management, audit, technical infrastructure.
- Search business records by name, explicit no-match results, close a participation review and reopen it, report cancelled verification/report prompts without falsely saying Updated, prevent duplicate clicks while a trust action is executing, clear stale trust/review data on failed refresh, clear draft announcement preview on logout. The technical JSON and lifecycle reference are collapsed read-only information.
- Existing endpoints, server authorization, role limits, MFA, publication rules, revision checks, promotions implementation, migrations and existing asset count remain unchanged. No credentials, customer data, production gates or resources changed.

Validation: `node --check platform.js` passed. `scripts/admin_console_navigation_browser.py` passed in a real local Chromium browser with a synthetic intercepted HTTP fixture (mobile 390px, desktop 1280px; navigation and count links, business search/empty results, cancelled verification with no mutation, stale revision error then successful controls mutation, logout cleanup, auditor disabled writes and hidden owner/promotion navigation, no page errors/horizontal overflow). It verifies frontend wiring, NOT real backend execution or production security. Host full browser acceptance including existing authenticated D1 tests is mandatory. On staging repeat owner MFA sign-in, verification, review, announcement/promotion draft/publish/withdraw, controls, incidents and audit, using fictional records and preserving live security.

Do not merge or deploy ahead of PR #146. Reconcile with current main, verify required CI, then generate a new release package and pins-only staging change. Production remains unchanged.

## TCDC-ADMIN-R02 — Owner-requested master console redesign (2026-12-30)

**Scope:** administrator-facing UI only. No database migration, authority change, session duration change, merchant identity change, billing activation, verification/publication rule change, or deployment pin change.

- Desktop: compact signed-in toolbar, grouped sidebar, page title and one route-specific content outlet.
- Mobile: compact toolbar and an expandable navigation menu; selecting a workspace closes the menu and focuses the page title at the top. Dashboard cards lead directly to operations.
- Each existing canonical /platform path continues to work. Inactive sections are kept in a hidden page bank outside the outlet; the selected section is mounted into the outlet. The shell uses history navigation rather than anchor scrolling or loading authentication again during a route change. Reloading a browser tab still requires the existing authentication procedure until a separately reviewed session-persistence change is implemented.
- Business workspaces are grouped as All businesses, Verification, and Publication requests. The verification directory filters actual badge states: all, unverified, verified, revoked. Counts describe the fetched directory, not all historical rows. No unverified account is falsely described as a submitted request. The publication review queue retains its existing approval policy; it does not automatically grant or revoke a badge.
- Every existing mutation and MFA/owner check remains unchanged. No fake actions or new store-side authority.
- The synthetic browser test asserts exactly one mounted route, mobile menu, navigation/back, status filters, owner and auditor restrictions, cancellation and stale handling. CI captures synthetic desktop/mobile screenshots for review.

Next distinct operations (not implemented by this change): media uploading and receipt selection; secure longer-lived administrator session and reload restoration; verification request and publication lifecycle policy; account-level MFA/one-business onboarding; merchant sharing and contacts; billing only after its separately authorized integration. Existing businesses and data are not deleted or revoked by this redesign.
