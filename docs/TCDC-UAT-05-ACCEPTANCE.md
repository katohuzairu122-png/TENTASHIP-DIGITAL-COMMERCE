# TCDC-UAT-05 — Staging acceptance checklist and real-device instructions

Status: PREPARED. Staging currently has 43 receipts; nothing has been deployed or migrated by the agent.

## A. Consolidated staging release (Owner-authorised run only)
1. Merge the UAT-04/05 pull requests. Pin the MERGED commit: fill `SOURCE_COMMIT` and `BUNDLE_SHA256` in `scripts/staging-exec-final/RELEASE.pin` through a pins-only change (migration pins for 0044 and 0045 are already set and verified by tests).
2. Run the manual "Staging deploy" workflow in `verify-only` first (preflight + verified backup, no remote change), then `deploy` (migrates 0044 then 0045, ledger 43 → 45, deploys, runs read-only acceptance). The Git Bash scripts in `scripts/staging-exec-final` are the fallback.
3. Rollback: forward-fix only once MFA factors, orders or requests exist. Before migration the verified backup and D1 bookmark are in the run evidence; never re-promote a Worker older than version 0037.

## B. Staging functional acceptance (use synthetic data only)
| Area | Check |
|---|---|
| Session persistence | Sign in, reload: still signed in. Wait > 1 hour idle: signed out. Close tab, reopen within the hour: still signed in. Sign out: stays signed out after reload. Re-authentication prompt on "sign out everywhere" and when retiring a location |
| MFA | Enrol a factor; sign out; sign in needs a code; wrong code refused; recovery code works once |
| Inventory | Stock list is compact and searchable; adjust stock; quantity never negative; sold-out item cannot be ordered |
| Locations | Add, rename, retire (not default, not in use); retired locations disappear from selectors |
| Photos | Add up to five photos (gallery and camera), set cover, reorder, remove, describe; "Free up unused photo storage" removes only unused photos older than an hour |
| Storefront | Menu shows prices as `UGX 150,000`, "+N" badge, gallery swipe/zoom, Basket/Requests/Details navigation, one payment statement only |
| Publication approvals | First business publication and first full menu need approval (submit from the preview); routine menu updates and product edits do not; "Open published menu" appears in the preview once live |
| Customer requests / checkout | Ask availability, request order, quotation conversation, guest tracking with the private key, cash checkout; no online payment appears |
| Institutional console | Named operator signs in with MFA; approve/reject a review; platform pause controls; audit page |
| Isolation | Unauthenticated request to the staging host is stopped by Access |

## C. Real-device acceptance (physical phones; the automated checks use emulated viewports only)
Devices: one Android phone (Chrome) and one iPhone (Safari); optionally a tablet and a desktop browser.
1. Open the staging address (Access sign-in). Sign in as the synthetic owner.
2. Add a product with a photo taken with the **camera**; add two more from the **gallery**; confirm upload progress and the cover badge.
3. Open the ⋮ menu: it must appear as a bottom sheet, buttons at least thumb-sized, nothing cut off at the screen edge.
4. Preview the menu in Desktop and Mobile modes; confirm they look different; return with "Keep editing".
5. Publish (or request approval), then open the customer page: swipe the gallery, pinch/tap to zoom, add to basket, request.
6. Rotate the device; confirm no horizontal scrolling anywhere.
7. Install to the home screen (Add to Home Screen) and reopen: the app opens at the discovery page; no private data is cached offline.
8. With VoiceOver or TalkBack on, move through the menu and the photo manager: every control has a spoken name.
Record device, OS, browser, result and screenshot for each step. Anything failing blocks release.
