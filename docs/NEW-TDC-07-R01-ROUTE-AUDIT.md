# NEW-TDC-07-R01 — Per-route audit of Python-reference API routes against the Worker

Generated from the executable table in `cloudflare/rehearsal/route-audit.test.mjs` (the test fails if a Python route literal in `tcdc/*.py` is unclassified or stale, if a `native` route is not served by the Worker, or if an `excluded` route silently becomes served). Scope basis: Owner-approved Worker-native MVP (merchant MFA included, SSO/capacity groups/mobile service deferred, email delivery not activated, integrations/billing inactive).

Result: **58 literals — 40 native (incl. renamed equivalents), 16 individually justified exclusions, 2 non-route fragments.** The R01 sweep implemented only one route: `GET /api/v1/health` (liveness; no data). No excluded route is essential to the approved MVP journey.

## Excluded routes (justified)
| Python route | Justification |
|---|---|
| `/api/v1/ready` | Worker fails closed per request (environment assertion + schema checks); a separate readiness route adds no MVP value |
| `/api/v1/auth/invitations/accept` | staff invitations need verified email delivery (provider not activated, Owner authorization pending); owner/manager MVP does not require staff onboarding |
| `/api/v1/auth/invitations/preview` | same staff-invitation family as invitations/accept; deferred with verified email delivery |
| `/api/v1/auth/sessions/rotate` | sessions expire in 1 h and can be revoked; rotation is not required for the MVP |
| `/api/v1/businesses/([a-f0-9]{32})/(regional\|data-inventory)` | regional preferences and data inventory are governance extras; no currency conversion/taxation is claimed; MVP uses explicit per-item currency |
| `/api/v1/businesses/([a-f0-9]{32})/analytics` | commerce intelligence is outside the approved MVP; attendance analytics is native |
| `/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/storefront` | Batch 07 template designer; the R02 customer menu replaces merchant styling for the MVP and never accepts merchant HTML/CSS |
| `/api/v1/businesses/([a-f0-9]{32})/industry-packages` | starter presets are optional; R02 fast item entry covers quick setup; no fabricated products |
| `/api/v1/businesses/([a-f0-9]{32})/invitations(?:/([a-f0-9]{32}))?` | same staff-invitation family as auth/invitations; deferred with verified email delivery |
| `/api/v1/businesses/([a-f0-9]{32})/licence` | licences are operator/CLI managed; the Worker enforces them internally; a merchant read view is not an MVP requirement |
| `/api/v1/businesses/([a-f0-9]{32})/subscription(?:/(deployment-drafts))?` | subscription/dedicated-deployment drafts are inactive by Owner decision (OD-05); no billing |
| `/api/v1/global/locales/([a-z]{2})` | Worker serves localization as static i18n assets; fr/ar remain unreviewed |
| `/api/v1/industry-packages` | same optional starter-preset family as the per-business route; not required for the MVP |
| `/api/v1/integrations/events` | external integrations are inactive drafts by Owner decision; no data leaves the product |
| `/api/v1/integrations/orders/(` | same inactive external-integration family as integrations/events; no external data flow is authorized |
| `/api/v1/integrations/pos-sync` | same inactive external-integration family as integrations/events; no external data flow is authorized |

## Native routes (served by the Worker)
| Python route | Note |
|---|---|
| `/api/v1/health` | added in R01: liveness only, no data |
| `/api/v1/auth/recovery/confirm` | native name is /auth/recovery/reset (NEW-TDC-04) |
| `/api/v1/auth/security` | native equivalent /auth/account (verification, MFA and session status) |
| `/api/v1/auth/sessions/revoke-all` | MVP-01 |
| `/api/v1/auth/verification/confirm` | native name is /auth/verify-email/confirm |
| `/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory(?:/([a-f0-9]{32})(?:/(reconcile\|reservations\|history\|expire)(?:/([a-f0-9]{32})/(release\|consume))?)?)?` | native |
| `/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/expiry-jobs` | native |
| `/api/v1/businesses/([a-f0-9]{32})/branches/([a-f0-9]{32})/inventory/sweep` | native |
| `/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/entries/([a-f0-9]{32})/images` | native |
| `/api/v1/businesses/([a-f0-9]{32})/images/([a-f0-9]{32})` | served by the media branch of the application core (private, tenant-checked); verified by menu-storefront.test.mjs |
| `/api/v1/businesses/([a-f0-9]{32})/overview` | native |
| `/api/v1/businesses/([a-f0-9]{32})/pcom` | native |
| `/api/v1/businesses/([a-f0-9]{32})/pcom/locations` | native |
| `/api/v1/businesses/([a-f0-9]{32})/privacy-cases(?:/([a-f0-9]{32}))?` | native |
| `/api/v1/businesses/([a-f0-9]{32})/qr(?:/([a-f0-9]{32})(?:/(svg\|analytics))?)?` | native |
| `/api/v1/institutional/enrollment/confirm` | native |
| `/api/v1/institutional/login` | native |
| `/api/v1/institutional/logout` | native |
| `/api/v1/institutional/mfa/confirm` | native |
| `/api/v1/institutional/mfa/start` | native |
| `/api/v1/institutional/session` | native |
| `/api/v1/pcom/account` | native |
| `/api/v1/pcom/profiles` | native |
| `/api/v1/pcom/register` | native |
| `/api/v1/platform/(overview\|controls\|businesses\|incidents\|audit)(?:/([a-f0-9]{32}))?` | native |
| `/api/v1/platform/audit-page/([0-9]{1,19})` | native |
| `/api/v1/platform/incidents/([a-f0-9]{32})/updates` | native |
| `/api/v1/platform/pcom/(` | native |
| `/api/v1/platform/pcom/([a-f0-9]{32})` | native |
| `/api/v1/platform/policy-drafts` | native |
| `/api/v1/platform/policy-drafts/([a-f0-9]{32})/reviews` | native |
| `/api/v1/platform/privacy-cases(?:/([a-f0-9]{32}))?` | native |
| `/api/v1/public/(orders\|requests)/(` | native |
| `/api/v1/public/commerce/(store\|q)/(` | /store/ native; QR-scoped (/q/) requests are served by the QR resolver path |
| `/api/v1/public/commerce/{kind}/{key}/quote` | native |
| `/api/v1/public/discovery` | served outside the route table by the application core; verified by discovery tests |
| `/api/v1/public/orders/(` | native |
| `/api/v1/public/pcom/storefront/` | native |
| `/api/v1/public/pcom/storefront/(` | native |
| `/api/v1/public/requests/(` | native |

## Non-route fragments
- `/api/v1/` — dispatch prefix, not a route
- `/api/v1/businesses/(` — regex prefix fragment, covered by the concrete business routes below

## Limits
The audit establishes presence/absence of Worker routes and records scope justifications; it does not prove behavioural parity of renamed equivalents beyond their own tests. Excluded families stay Python-reference-only and must be re-audited if the Owner expands scope.
