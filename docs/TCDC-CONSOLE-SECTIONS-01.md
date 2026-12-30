# TCDC-CONSOLE-SECTIONS-01 — Institutional console sections (provisional, local; nothing deployed)

## Purpose and scope
The `/platform` console showed every tool in one scroll. It is now split into eight sections with a menu: Overview, Businesses, Approvals, Promotions, Reports, Controls, Team, Audit. One section is visible at a time; **Refresh all** lives in the menu so it is reachable from every section. Front-end only: no migration, no Worker route, no permission or authorization change, no new static asset (33 served assets unchanged).

## Behaviour
- Sections are switched with a `console-off` class; the existing `hidden` logic (sign-in, operator-only panels, founding-owner Team panel) is untouched, so a section tab appears only when at least one of its panels is visible to the signed-in administrator. Promotions needs a named operator session; Team needs the bound founding owner.
- Display-only rows (runtime health, commerce lifecycle) no longer draw an arrow. `storefront.css` emptied `content` but the arrow is border-drawn, so it still showed; `.r02-row.no-chev::after{display:none}` fixes it.
- Approving, returning or rejecting a publication review now shows a confirmation line.
- Businesses section explains that **Record local review** / badge review record synthetic eligibility flags and do **not** publish a business; publication approval is only under Approvals.

## Evidence (local, synthetic, actual commands)
- `TCDC_BROWSER=chromium python3 scripts/admin_access_acceptance.py <dir>`: 29 PASS, rc=0 (includes new checks: confirmation message, one section at a time, Refresh all reachable, menu contents, Promotions opens, no arrows on display-only rows, overview fits viewport).
- `scripts/r02_visual_run.sh <dir>`: ALL PASS 95. `PYTHONPATH=. python3 scripts/com_mvp_release_browser.py`: rc=0.
- `unittest tests.test_institutional_access_ui tests.test_merchant tests.test_platform`: 21 OK.
- Existing scripts that drove console panels now click the section tab first: `admin_access_acceptance.py`, `uat02_acceptance.py` (edited, not run locally), `com_mvp_release_browser.py`, `r02_visual_capture.py`, `promotion-media.test.mjs`.
- NOT PASSING LOCALLY, NOT CAUSED BY THIS CHANGE: `node --test --test-name-pattern='P4 named operator' cloudflare/rehearsal/promotion-media.test.mjs` fails at the video-preview step (`#promo-preview img`) both with and without this change in this sandbox; image publish/withdraw steps before it pass. Hosted CI is the authority.
- Firefox and WebKit, physical-device and accessibility acceptance are NOT RUN here (hosted CI runs all three engines).

## Limits
Desktop/mobile layout was checked by the scripted viewport check only; Owner visual acceptance is pending. Staging is unchanged until a protected deploy. Production NO-GO.
