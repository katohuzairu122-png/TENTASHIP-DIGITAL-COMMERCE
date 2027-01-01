# TCDC-CUSTOMER-ORDER-R02 — completion register (provisional, local; nothing deployed)

Authorised work order: GitHub Issue #167. Stacked on PR #166 (R01). Production remains NO-GO. No migration after 0051; 0001–0050 unchanged.

## Block status

| Block | Status | Evidence |
|---|---|---|
| R02A reconcile R01 baseline | DONE | `scripts/customer_order_baseline.sh` now ENGINE 17/17, open GAP 1 of 11 (R01B-3 windowing, deliberately deferred) |
| R02B images | DONE (structural validation) | `image-formats.mjs`, `image-formats.test.mjs` (6), publication-governance test; WebP/JPEG/PNG admission, metadata stripped, 480 px thumbnail object |
| R02C basket / checkout pages | DONE | `/shop/{id}/basket`, `/shop/{id}/checkout`, `/commerce/store/{id}/basket|checkout`; baseline checks `basket-page`, `checkout-page` |
| R02D merchant order cards | DONE | plain wording, short reference, total, waiting time, plain next action; baseline gap R01I-1 now MET |
| R02E My orders storage | DONE (default-on) | notice, persistent opt-out, 30-day expiry, remove one / forget all; keys never in URLs or notification bodies |
| R02F open-order limits + abuse | DONE server side | migration 0051, trigger `commerce_orders_open_cap`, 20-way race test, owner-only `GET/PUT /pcom/order-limit`; **no merchant UI control yet** |
| R02G fr/ar + RTL | DONE for customer pages (unreviewed) | `TCDC_I18N.translatePage`, language switcher, `data-user` exclusion, screenshot matrix |
| R02H accessibility / targets | PARTIAL | a11y script passes (no sideways scroll at 320/390/768, names, alt, focus ring, 200 % text, reduced motion); not a WCAG audit |
| R02I regression | see "Test evidence" | |
| R02J staging preparation | PREPARED, not executed | see "Staging" |
| R02K notifications | DONE server side with synthetic/disabled adapters | outbox, receipts, consent, verification, dedupe, retry; **no live provider; no customer preference UI yet** |

## Decisions applied (Owner, Issue #167)
1. My orders on by default with notice, opt-out and removal. 2. Merchant reminder after 30 minutes (in-app; email/SMS/push reminders are not sent). 3. WebP, JPEG and backward-compatible PNG. 4. Configurable per-business open-order limit. 5. Existing merchant permissions retained (limit setting is owner-only, like other commercial settings). 6. Email, SMS and push implemented as provider-independent channels.

## PROPOSED defaults (Owner review needed; none is an approved commercial rule)
- Default open-order limit per business: **100** (range 1–1000; open = submitted, accepted, in progress, ready). Over the limit the customer sees "business busy", HTTP 429, retry later.
- Abuse buckets on public order submission: 30 per client per 15 minutes (existing), **240 per destination business per 15 minutes**, **3000 global per 15 minutes**. These are per-D1 counters, not a WAF; a Cloudflare rate-limiting rule is recommended on top.
- My orders retention on device: 30 days, 20 orders.
- Notification: 6 code requests per order per 15 minutes; 6-digit code, 10-minute life, at most 9 guesses; 5 delivery attempts with 60·2^n second backoff (capped 1 hour).
- Image limits unchanged: 512 KiB per picture, 1024 px side, 480 px thumbnail (64 KiB).

## Security notes
- Tracking keys are bearer secrets. They stay in the browser (`localStorage` list and `sessionStorage`) only when the customer has not opted out; never in URLs, referrers, logs, notification bodies or outbox rows. Encrypting the stored key with a non-extractable WebCrypto key was **not** implemented (it would not defend against script running in the page); removal, expiry and opt-out are the controls.
- Notification rows hold a destination only after explicit consent; verification code is hashed; consent is re-checked at send time; revoking stops pending rows; the outbox is tenant-scoped; receipts are append-only.
- Image admission is structural (markers/chunks, dimensions, size, metadata removal). It does not decode pixels; a malformed-but-structurally-valid image is served with `nosniff` and a fixed content type only.

## Known gaps (honest list)
- No real email adapter for order updates (existing Resend mailer has fixed account-mail purposes; a new approved template is needed), no SMS provider (cost and provider selection open, Owner), no web-push adapter. Every channel defaults to the `disabled` notifier; `channel_unavailable` is returned and nothing is sent.
- No scheduler: outbox dispatch runs inline after a merchant order change and through `dispatchDue`; a Cron Trigger needs Owner authorisation.
- No customer notification-preference panel and no merchant order-limit control in the UI yet (API and tests exist).
- The Python fallback server does not implement basket/checkout page routes, the limit trigger path UI, or the new routes (Worker-only behaviour).
- No light colour scheme exists on the customer pages (dark design only); the PDD asks for accessible light equivalents. Screenshots were captured with the light/dark scheme requested, and both render the same palette.
- Composite strings with numbers ("4 matching items", "Local amount due: KWD …, Delivery fee…") stay English; fr/ar are unreviewed by native speakers.
- PostgreSQL counterpart `postgres_migrations/0051…` is generated and checked by the converter only; not run on a server.
- Hosted CI, protected staging acceptance, physical-device and WCAG acceptance are not done. Pre-existing failure `trust-support.test.mjs` #292 (help page policy-banner text) is not caused by R02.

## Staging (R02J) — prepared, not executed
The staging pipeline still ends at migration 0050 (43 → 50 receipts) and the production pipeline at 0049. Before R02 can be accepted on staging the Owner must authorise a coordinated re-pin for 0051 exactly as `docs/TCDC-STAGING-REPIN-50.md` did for 0050 (common.sh, preflight, migrate, verify_backup, workflow, verify_release_package, RELEASE.pin, tests), then dispatch the protected staging workflow from `main` after merge and green CI. Production is unchanged and must not be touched.

Owner acceptance checklist once staged (synthetic data only): see `docs/TCDC-CUSTOMER-ORDER-R01-STAGING-CHECKLIST.md`, plus:
1. Upload a JPEG, WebP and PNG product photo; confirm thumbnail on the menu and full image in the item view.
2. Open `/shop/{id}` in fr and ar on a phone; confirm RTL, no English leaks except business/customer text.
3. Add to basket → basket page → checkout page → place order; confirm My orders notice, untick and re-tick, remove one order, forget all.
4. Lower a business's open-order limit to 1 via the API; a second order must show the busy message; restore it.
5. Confirm no email/SMS/push arrives (all channels disabled) and that notification subscribe returns `channel_unavailable`.

## Test evidence (local)
See the PR description and `docs/evidence-customer-order-r02/` summary if present. Commands: `node --test cloudflare/rehearsal/*.test.mjs`, `python3 -m unittest` (with `PYTHONPATH=tests`, `TCDC_D1_BROWSER` unset), `bash scripts/customer_order_baseline.sh`, `scripts/customer_order_a11y.sh`, `scripts/customer_order_screens.py`.

## Notification providers (Owner decisions 2026-01-01; implemented, all OFF by default)
| Channel | Adapter | Enabled only when | Data sent |
|---|---|---|---|
| Email | Existing Resend mailer (`resend-email-d1.mjs`) via closed purpose `order_update` | `TCDC_EMAIL_NOTIFICATIONS_ENABLED=true` and the Resend mailer itself is configured (`TCDC_EMAIL_MODE=resend`, key secret) | Plain-text template, business name and order reference only. No link, key or HTML; idempotent per outbox row. Staging/restricted runtimes still deliver only to their allow-list. |
| SMS | Twilio-compatible REST adapter (`notification-providers-d1.mjs`), fixed host `api.twilio.com` | `TCDC_SMS_ENABLED=true` + secrets `TCDC_SMS_ACCOUNT_SID`, `TCDC_SMS_AUTH_TOKEN`, `TCDC_SMS_FROM` | Same template text. **Costs money per message: needs separate Owner authorization before the switch is set.** |
| Push | Standards-based Web Push with VAPID (RFC 8030/8292), payload-less | `TCDC_PUSH_ENABLED=true` + `TCDC_VAPID_PUBLIC_KEY`, `TCDC_VAPID_PRIVATE_JWK` (secret), `TCDC_VAPID_SUBJECT` | Nothing: the service worker shows a fixed generic notice ("One of your orders has an update.") and stores nothing. Endpoints are limited to known push-service hosts. |

Any missing or malformed setting leaves only that channel disabled (never an error in request handling). In-app updates on the tracking page are unchanged and always on. Push has no typed code: the browser permission prompt plus the subscription is the proof; email and SMS still require a verified code. Verified locally with injected fake `fetch` only (`notification-providers.test.mjs`): no provider was contacted, no message sent, no spend.

Owner actions before any live use: choose and provision the provider accounts, save the secrets in the protected Environment (never Git), set the channel switch, and authorise SMS spend. Email volume shares the Resend plan limit (100/day); a provider 429 is retried with backoff up to 5 attempts, then recorded as failed.
