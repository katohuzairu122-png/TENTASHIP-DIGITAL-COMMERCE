# BUSINESS-LINK-R01 — local continuation & protected release handoff

Date: 2027-01-01. Repository: `katohuzairu122-png/TENTASHIP-DIGITAL-COMMERCE`. Recovered base: `667432eccbd3bc7518fe555c1474fea3909141ab` (merged PR #170; PR head `12154f02eaebf45a6419f6b6a64e7493c598f17e`). Source candidate is local only; no commit on remote. The approved Business Link roadmap (10 pages) and Commerce R02 roadmap govern this work. No visual acceptance is claimed.

## Release gate

Main previously showed seven of eight workflows successful; browser acceptance was cancelled (run 53190370439). Protected staging last verified in run 53145846476: receipt 51, Worker `7ae50da1-a90e-4440-8069-2d372d34df54`, eight profiles, four MFA factors, clean foreign keys, verified backup (144 tables, 488 rows). Those are historical evidence, not fresh live verification. PR #170's source has not been proven deployed. No account or provider is enabled. The billing dashboard was behind a sign-in gate and remaining included Actions allowance could not be verified. Do not start a remote rerun, verification, or deployment until zero additional spend can be assured. Never bypass a branch, protected Environment, MFA, backup, drift or release pin gate. Use existing staging workflow, exact reviewed main, documented verification and backup, ledger 51, no reapplication of migration 0051, and forward recovery if needed. Production remains NO-GO.

## Phase compliance register

| Phase | Local candidate | Remaining before acceptance |
|---|---|---|
| BL-01 Branding and business identity | Existing profile identity/activity/country; draft logo and cover with existing catalogue images; same publication pipeline | Independent branding media upload not added; actual image crop/device review and visual sign-off |
| BL-02 Public business page | Single existing storefront, Shop/About/Gallery/Updates anchors, curated gallery and plain-text updates; approved snapshot only; order/quote/booking actions conditional on eligibility | Browser comparison to approved mobile/desktop illustrations; no standalone parallel pages; native-language review |
| BL-03 Link/QR destinations | Existing `/b/`, `/shop/`, `/q/`; existing business/product/table QR records; protected create and lifecycle, canonical link and matrix, product detail destination, table context | Actual QR decode on phone; table context is informational, not a privileged table assignment or automatic order; production domain not changed |
| BL-04 Print pack | Preview, copy, SVG, PNG and A4 per-code PDF pack for selected active codes | Actual generated QR decode/print, branded signage formats and desktop/mobile acceptance; print layout is a simple functional candidate, not approved artwork |
| BL-05 Updates/followers | Published text updates via existing versioned design | Followers not implemented: approve account-free consent, revoke procedure and retention; no external channels activated |
| BL-06 Insights | Tenant-scoped, read-only aggregate QR request counters and existing seven-day order counts, with no new surveillance | No unique follower count, referrer/device data, link attribution or conversion metric; decide privacy/measurement definitions before collecting data |
| BL-07 Workflow/accessibility/visual | Logical workflow stages mapped; language strings and logical styles added; focused and synthetic probes pass | Full actual browser/accessibility, desktop/mobile screenshots and side-by-side approved illustration review; French/Arabic native review; full regressions and protected staging acceptance |

## UWS-05 register (source-level, not visual acceptance)

| Operation | START / INPUT / REVIEW / EXECUTE / FINISH & RETURN |
|---|---|
| Appearance, gallery, updates | Open existing menu workspace / select catalogue media or text / confirm save draft / owner-only revision-checked design update / show draft result, stay in workspace; preview and existing publish separately |
| Publication | Existing review/publish control / current catalogue revision / approved review gate where applicable / existing publish engine / current published state or recover in existing editor |
| QR creation | Existing QR workspace / select published product or table branch and label / confirm and prevent duplicate / existing permission-checked creation / refresh QR list; ambiguous failure requires reload |
| QR enable, disable or retire | Select record / confirm state / validate current revision and permission / existing lifecycle engine / refresh list, preserve denial/recovery |
| Download and print | Select available QR(s) / inspect destination preview / reject unapproved, retired or disabled target / render selected export locally / return to list and browser download |
| Insights | Open section / existing tenant / automatic access checks / read aggregates / show results and stay in workspace |
| Order, quote or booking | Eligible public CTA / existing details / confirm the request / existing account-free request/order engine with guarded retries / confirmation and menu or deliberate new request |
| Follower consent and attribution | Not implemented or represented as complete. Await explicit policy and lifecycle design. |

## Local scope and decisions

Technical candidate bounds selected for usability and safety (not product policy defaults): gallery at most 12 catalogue images; up to five plain-text updates with title/body 80/300 characters; PDF up to 12 selected active QR codes. Existing seven-day order insight window is a read window, not a personal-data retention policy. Select existing media rather than create another media pipeline. These decisions can be adjusted after Owner review. No numeric open-order, abuse-cap, or retention values are ratified by this work. Existing catalogue design storage, snapshot, media validation, authorization, account-free ordering, offline payments, MFA and tenant isolation reused. No migrations, new data engine, external services, paid actions, provider activation, remote branch or release changes.

## Evidence and validation limits

30 focused Node checks (including publication boundaries, request review/retry, QR export PDF geometry, media compatibility, notification disabled default); 24 loopback synthetic HTTP checks (including cross-tenant and anonymous denials, draft privacy, public approval, QR enable/disable/withdrawal, tenant-scoped insights); 54 R01 local security controls held. The HTTP environment emulates D1 and R2 with synthetic SQLite fixtures, not Cloudflare edge. The QR PDF test uses a synthetic matrix, not a phone scan. Actual browser executables are unavailable; no real mobile/desktop screenshots, scan, WCAG audit, screen reader, live acceptance, or visual sign-off. Full hosted regression remains pending. See accompanying evidence for actual test outcomes. Never call the project or all seven phases accepted merely because focused tests pass.

Final recheck: exact main remains the recovered base; seven successful push workflows and one cancelled browser workflow. In run 53190370439, browser-uat04 succeeded, browser job 164714107817 remains cancelled. The local focused test rerun passed 30/30 on the final source. Additional direct Miniflare storefront suite could not import `miniflare`. Python storefront could not import `qrcode`; the combined Python regression was stopped without a complete result. Local Playwright could launch none of Chromium, Firefox or WebKit (missing executables). These are explicit acceptance blockers rather than evidence of product failure or success.

## Local acceptance continuation — 2027-01-02

Owner explicitly requested local-only continuation; do not rerun hosted checks or dispatch staging. Read-only recheck found identical main `667432eccbd3bc7518fe555c1474fea3909141ab`; seven successful workflows, browser run 53190370439 cancelled (browser-uat04 succeeded, browser job 164714107817 cancelled).

Added a dedicated synthetic browser runner `scripts/business_link_browser.sh` / `scripts/business_link_browser.py`: merchant branding draft, public privacy, preview and publish, product/table QR creation, independent actual canvas and downloaded PNG decoding, two-code PDF export, disabled QR denial and insights; public English/French/Arabic at 320/390/768/1280 px light/dark, direction, accessible section targets, image loading, viewport checks and full-page screenshot evidence. The fixture and existing QR test now pass their original local listening port to the Worker Request so that canonical QR destinations match browser origin. This changes **only test fixture code**, not actual deployed origin rules. Runner rejects non-loopback URLs and non-synthetic credentials. No automatic CI wiring or hosted job.

Validation: Python compilation, shell syntax and both JS syntax checks passed; seven fixture scope guards passed and 30/30 focused regression tests passed. Attempt to run the real fixture failed at startup because Miniflare is absent. Browser binaries and jsQR are also absent locally. No browser scenario or screenshot executed in this round and no visual acceptance claimed. Await Owner decisions before server-side follower or retention policy work. No new remote state, migration, provider activation or spend.
