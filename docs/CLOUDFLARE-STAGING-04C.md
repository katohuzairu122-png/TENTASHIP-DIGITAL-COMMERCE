# STAGING-04C — synthetic transaction acceptance and operational certification

Date: 2026-12-19. Scope: isolated synthetic acceptance and restricted live staging; production/public release NO-GO.

## Existing restricted deployment evidence

- Main release 3865bdc27a04fd830cbd880af164e4f04bc48cdb; Worker version 8bbbe4a8-f11f-4341-84df-6ec8451ca324 at 100%; deployment 399dc63e-64c5-4b05-b9fa-3c3b1d317f59 (2026-12-19 07:52:26 UTC).
- Post-deployment external denial job 155703861949, run 50447270218: all ten unauthenticated routes redirected to Cloudflare Access. Owner passed the edge authentication step and the merchant sign-in page rendered; separate application authentication was not completed.
- Read-only baseline on 2026-12-19: 1 user and business/profile, 2 branches/catalogues, 4 entries, 1 details record, 33 migration receipts; zero foreign-key violations. Zero media, publication versions, stock, reservations, inventory events, orders, allocation receipts, commercial requests, conversions and institutional accounts. All publication, orders and request eligibility flags false.
- No production, public activation, credential replacement, live data write, migration, or deployment in this test-only change.

## Isolated test extension

The native Worker end-to-end acceptance uses a new temporary Miniflare namespace, private D1/R2, all migrations, generated fixture custody key and non-routable example.invalid merchant/operator identities. Replace direct eligibility SQL in the STAGING-04A/B journey with trusted local synthetic enrollment issuance, authenticated enrollment, factor setup/confirmation, TOTP login and replay rejection, local named authority activation, and the actual guarded institutional review API. Check rejection before activation, rejection of a merchant token and incomplete/stale review, then verify publication/orders, stock and media persistence, reservation guards, order competition, allocation, fulfillment and guest isolation. Close the synthetic publication and order capability via the review API; verify private media retained, guest media revoked, reviewed catalogue reverted to draft, audit receipts and logout/disable. The fixture directory is removed, not connected to staging or production.

## Certification boundary

A passing hosted isolated test verifies the software's synthetic lifecycle, not live operational certification. The independent custody/recovery prerequisite for institutional accounts in shared staging remains open. Never create or activate a live institutional account or use direct live SQL to grant eligibility. The approved tester may establish a dedicated fictional private merchant via the normal application registration flow, perform catalogue, variant, media, and stock checks, and demonstrate persistence. No storefront address reservation, publication, customer requests, orders, payments, or public changes are authorized before separate gate closure. Full live synthetic order acceptance, restoration/recovery certification, and the final owner signature remain outstanding.
