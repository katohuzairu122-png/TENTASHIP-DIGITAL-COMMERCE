# TCDC-UAT-01/02-RFINAL — Consolidated interface, navigation and functional refinement (provisional, local)

Status: IMPLEMENTED — OWNER VISUAL AND FUNCTIONAL ACCEPTANCE REQUIRED. No deployment, remote migration, Access/DNS change, e-mail or payment activation. Production NO-GO. No migration added (0001–0041 unchanged); one new static asset (`customer-shell.js`, Worker allow-list now 26 files).

## Advanced Console resolution (item L)
| Question | Finding |
|---|---|
| Route | `/merchant` (`merchant.html` + `merchant.js`, Batch 13 console with its own bearer sign-in) exists **only** in the Python WSGI fallback. The authoritative Worker returns **404** for `/merchant` (verified by request on the local Worker). |
| Where it was linked | The merchant workspace **More** tab, the **Growth** tab (second copy found during self-review) and the profile list (`/merchant/personal`, a loop back to the same page). |
| Classification | Legacy local operator console, superseded by the workspace tabs; not a platform admin and not an incomplete Worker module. |
| Action | All three links removed. Legitimate functions are reachable from the workspace: Orders (incl. finance), Stock and availability, Contact and location, Alerts, Appointments/Attendance, Growth and plan, Business settings and locations. Platform administration stays at `/platform` and `/platform/governance` under separate institutional MFA sign-in. Backend code and the Python fallback route are **not** deleted. |
| Guard | `tests/test_rfinal_shell.py` fails if the link returns. |

## Implemented
- **Customer shell (item P / K):** `tcdc/static/customer-shell.js` renders one navigation (Home, Explore, Orders, Requests, Account; icon + label) on Discover, Track order, Payment summary, My requests and the signed-out Account screen. Active item from the route (payment summary → Orders; search/filter → Explore via `#discover`). Mobile: fixed bottom bar with reserved page padding; ≥760 px: sticky top bar. Hidden inside the signed-in merchant workspace; business storefront (`/shop`, `/store`, `/s`) and platform navigation are untouched. Browsing needs no registration.
- **Merchant shell (A–C, E):** one-screen My businesses (compact cards: name, role · category, publication status); app bar with My businesses / Account / Sign out; dedicated Account settings (password, e-mail verification, sessions, two-step verification, language). Removed "Session held in memory". Where the server's MFA policy requires a factor (owner/manager) the Turn-off control is replaced by an explanation; direct `POST /auth/mfa/disable` is unchanged and still ends all sessions and holds the account to enrolment-only on next sign-in (existing `mfa-enforcement.test.mjs`). Language moved to the sign-in card and Account settings (single switcher element). Sign-in centred, redundant headings removed (page title kept for assistive technology).
- **Navigation reconciled with capability:** Product: Home, Products, Menu, Orders, Messages, More. Service: Home, Services, Menu, Appointments, Messages, More. Mixed: Home, Catalogue, Menu, Orders, Appointments, Messages, More. Quotation: Home, Catalogue, Menu, Quotations, More. Attendance is a segmented view inside Appointments (services only); table/room booking attendance appears only if such bookings exist. Phones: single scrollable row (inside the nav only).
- **Home:** real setup progress (4 steps from live state) with the next action.
- **Catalogue / preview (F, G):** per-product actions are a dropdown on desktop and a bottom sheet with a Close button on phones; preview is a full-screen overlay using the existing customer renderer in a sandboxed iframe with Desktop/Mobile modes; previewing publishes nothing.
- **Onboarding (D):** time zone is a select over valid IANA ids (country-suggested); ownership/operation groups stacked and aligned.
- **Locations (I):** reached from More → Business settings and locations; compact rows. Only *add* exists server-side; edit/retire are **not implemented** (no route) and are not shown.
- **Publication governance (G):** unchanged and re-verified (default-deny trigger 0041; operator PUT cannot grant `publication` without an approval); UAT-02 acceptance passes.

## Not done / genuine gaps
- Business-storefront nav (server-rendered `/shop`) deliberately separate and not re-skinned.
- Customer "Account" destination is the existing sign-in/registration (there is no separate customer identity); it is not claimed otherwise.
- `/discover?q=` is rejected by the Worker's static-route validation (pre-existing); search state is client-side, so Explore is signalled with `#discover`.
- Quotation businesses show one "Quotations" tab (conversation lives there); no separate Messages module exists.
- fr/ar strings for new text are unreviewed machine drafts. No real device or WCAG certification; hosted CI not yet run for this branch. Staging has NOT been updated: a new pinned runbook (26 assets) is needed before any deployment and requires Owner authorization.
