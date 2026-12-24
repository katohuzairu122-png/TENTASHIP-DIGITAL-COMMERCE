# TCDC-FINAL-01–08 — Consolidated MVP completion (provisional, local; staging NOT changed)

## Scope and honesty note
- The "TCDC-RFINAL-02A–J development specification" named in the directive was **not supplied** in this session. Scope was derived from the integrated `TCDC-UAT-03-R03` package's own outstanding lists and from the directive text. The Owner should confirm nothing in 02A–J is missing.
- Integrated selectively onto the latest baseline (`6889c2a`): the five installable-app assets, mobile merchant navigation, WebP photo handling, service-specific headings, contact visibility switches and 12 unreviewed fr/ar strings. **Not** applied: the zip's `scripts/staging-exec-uat/*`, `reference/claude-staging/*` and its UAT-03 docs (historical or older than main).

## Delivered
| Area | Result |
|---|---|
| Business location management | Migration 0042 (`pcom_location_retirements`, immutable; retire guard refuses default locations and locations with stock, QR, bookings, orders, requests or staff; retired locations cannot receive new stock/QR/resources/staff). Owner-only `POST …/pcom/locations/{branch}/rename` and `/retire`, audited. UI: inline rename, two-step retire, retired badge, retired locations hidden from selectors. PostgreSQL counterpart compiled and exercised on local PostgreSQL 16. |
| Free onboarding | "Free to start. No card or payment details are collected." on the entry screen. **No plan is auto-assigned and no billing is activated**; plan tiers, prices and the free-plan policy remain Owner decision OD-05. |
| Communications | Home shows an *Unread alerts* count with *Open alerts*; the alerts view has *Mark all shown as read*. Uses existing alert and read-receipt APIs. No external delivery (email/WhatsApp/push) is activated. |
| Mobile usability / app install | Web manifest, network-only service worker (no cache, no private data), icons; Worker allow-list is 31 assets. Tests assert files, manifest/PNG sizes, no caching APIs, and the five shells declare the manifest. Browser check at 360 and 390 px: no horizontal overflow, nav targets ≥44 px. |
| Institutional administration | Unchanged (PR #81 baseline); regression suites re-run. |
| Automated staging preparation | `scripts/staging-exec-final/` (preflight → backup → migrate 0042 → deploy → verify, `run_all.sh`), `RELEASE.pin` (refuses to run while `UNSET`), `scripts/verify_release_package.py`, workflow `staging-release-package.yml` (builds the package twice and requires an identical Worker bundle). |

## Boundaries preserved
No change to migrations 0001–0041; 0042 appended and pinned. No payment, subscription, provider, DNS, Access, production or other-product change. Nothing was deployed or migrated remotely.

## Remaining acceptance requirements
1. Owner review of this PR and merge; then a pins-only change filling `RELEASE.pin` from the merged commit's release-package artifact.
2. Owner-run staging execution of `scripts/staging-exec-final` (backup, 0042, deploy, verify) — **requires explicit authorization**.
3. Real-device Android/iOS install and visual acceptance; WCAG review; native-speaker review of fr/ar.
4. Staging service-worker behaviour behind Cloudflare Access redirects (the worker is network-only and does not intercept navigation caching, but this is unverified on staging).
5. Open Owner decisions: OD-05 (free plan policy), recovery email provider, administrator issuance, rotating the previously exposed staging password, and the 3-vs-2 staging profile discrepancy.
Production remains NO-GO.
