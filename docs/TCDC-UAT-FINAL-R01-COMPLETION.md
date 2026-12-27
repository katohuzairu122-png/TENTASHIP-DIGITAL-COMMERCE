# TCDC-UAT-FINAL-R01 — Owner manual acceptance corrections (provisional, local; staging not changed)

No migration (0001–0047 unchanged). Production NO-GO. Echo Grid untouched. 24-hour Access policy unchanged (86400 s cap retained).

## Changes
| Item | Finding | Change |
|---|---|---|
| 01 | Every asset request fetched Access signing keys with no cache or retry; one transient failure dropped a stylesheet while the HTML rendered. **Hypothesis, not yet confirmed live** (a recurrence would show `signing_keys` in the Access denial stage). | Bounded key cache (10 min fresh, 30 s unknown-key refresh cooldown, 1 h stale-if-error, one retry, coalesced loads). Verification is unchanged. Versioned static assets (`/assets/*` css/js/png, 200 only) get `private, max-age=300`; everything else stays `no-store`. Brand mark has intrinsic width/height so unstyled pages cannot show a huge logo. |
| 02 | Home/Explore had no brand bar, so navigation sat at the very top versus under the brand bar on other pages; `#discover` jump hid the heading under the sticky bar; category labels broke mid-word on phones. | Discovery uses the shared brand bar; `scroll-padding` for sticky/bottom bars; labels no longer break inside words. |
| 03 | Discovery used a separate text logo. | Same brand bar and `tcdc-workspace tcdc-customer` body classes as other customer pages. |
| 04 | "Local development" wording and the STAGING / TEST badge on deployed pages. | `relabelStatic` in the Worker rewrites only its own static files by `TCDC_ENVIRONMENT`: staging says staging; production removes the badge and development notes and **fails closed** (`environment_label_leak`) if any staging/local wording survives; local is untouched. |
| 05 | Order reference + password-type key looked like a login to browsers/password managers. | Distinct names, `autocomplete=off`, no spellcheck/autocapitalise, hex `pattern`/length, password-manager opt-out attributes, fields inert (`readonly`) until focused, input lower-cased before the existing strict validation. Keys remain masked and never enter URLs. |
| 06/07 | Verification only. | Existing `publication-governance.test.mjs` (three businesses under one account, each separately approved, tenant isolation) and discovery tests pass unchanged. Publication approval was not bypassed and nothing was auto-published. |

## Evidence (local synthetic, real browsers; not hosted, not a physical device, not WCAG certification)
- `scripts/uat_final_browser.py`: 207 checks per engine, **Chromium, Firefox and WebKit all PASS**: desktop and phone, English and Arabic RTL, 7 routes, stylesheet applied, no overflow, brand size, navigation position, private fields, axe-core serious/critical (WCAG A/AA tags) none.
- Same script against the pre-fix static files: 17 FAIL (navigation position, mid-word breaks, private-field semantics), proving the checks detect the defects.
- Worker suite `node --test cloudflare/rehearsal/*.test.mjs`: 187 tests, 184 pass, 0 fail, 3 skipped. Python: 660 tests, all pass with the pinned `esbuild@0.25.2` (an unpinned esbuild changes the bundle hash and fails the pin test; environment, not code).
- Mutation check: key cache disabled → 4 of 6 cache tests fail.

## Known limits
- Arabic: pages without the localisation script (e.g. order lookup) stay English left-to-right; the script records this as a known gap. fr/ar remain unreviewed.
- The "STAGING / TEST" badge remains hard-coded in the static files and is stripped for production only by the Worker; review before any production release.
- Staging is not updated. A deployment needs a pins-only re-pin of `scripts/staging-exec-final/RELEASE.pin` from the merge commit and an Owner-authorised protected run.
