# TCDC-CUSTOMER-ORDER-R01 — Owner staging and device checklist (PREPARED, NOT EXECUTED)

Purpose: the hands-on checks only you can do on the staging site and on real phones, after PR #166 is merged and **you** dispatch the protected staging release. Nothing here has been run on staging. No migration is involved (0001–0050 unchanged), so the release only replaces the Worker. Production stays NO-GO.

Use only synthetic names and a number you control. Payment is cash/offline: no money moves.

## A. Before you start
1. PR #166 merged, CI green on `main`, staging deploy dispatched by you (verify-only first if you prefer). Record the run link.
2. Two phones if possible: one as customer, one as merchant (or one phone plus a laptop). At least one Android (Chrome) and one iPhone (Safari) across the two.
3. A staging business that is **approved**, with **ordering switched on**, at least: one priced product with a picture, one product marked *Temporarily unavailable*, one product with no price.

## B. Customer journey (phone, signed out)
| # | Step | Expected |
|---|---|---|
| 1 | Open the business link or QR | Menu loads without sign-in; pictures appear as you scroll |
| 2 | Priced product | Shows **Add to basket**; unavailable/no-price products do not |
| 3 | Tap Add to basket twice | Basket tab count goes to 2; nothing is sent to the server |
| 4 | Open Basket | Step 1 of 3 shows your items |
| 5 | Choose collection or delivery, tap **Review my total** | Step 2 shows the total; text says nothing is reserved or paid |
| 6 | Fill name and phone, tick the agreement, leave *Keep this order in My orders* as you wish, **Place order** | Message says the order was sent, with a reference and plain status "Waiting for the business to confirm"; the private key is shown once |
| 7 | Reload the page | You can still see your order in this tab |
| 8 | Open **My orders** (Orders in the bottom bar) | The order is listed under Active (only if the box was ticked) |
| 9 | Close the browser fully, reopen, open My orders | Order still listed; opens without typing the key |
| 10 | **Forget all** | List empties after confirmation |

## C. Merchant journey (second phone)
| # | Step | Expected |
|---|---|---|
| 1 | Sign in, open the business, Orders tab | New order with *Waiting for your answer: N min*; list refreshes by itself every 30 s |
| 2 | Wait 30+ minutes unanswered (or note the time) | Card shows *Please reply soon*; banner *New orders waiting over 30 minutes...* on Orders and Home; text says nothing is sent by email, SMS or push |
| 3 | Accept the order | Moves to Confirmed |
| 4 | Customer phone: open My orders / reload tracking | Status "Confirmed by the business"; My orders shows **Status updated** until opened |
| 5 | Cancel/decline paths as you prefer | Customer sees the change in plain words |

## D. Things to judge with your own eyes
- Is Step 1/2/3 wording clear to a first-time customer? (Basket, total and details are still on one page.)
- Are pictures sharp enough **and** fast enough on mobile data? (Each picture can still be up to about 450 KB: see the baseline doc, block 6/7.)
- Do buttons feel easy to tap; is the *Compare* row on checkout too small?
- Does the *Keep this order in My orders on this device* default (ticked) feel right? On a shared phone it exposes the order list to the next user until forgotten.
- Is 30 minutes the right reminder threshold?

## E. Record for each item: PASS / FAIL / not tested, device, browser, date, screenshot. Report failures to me; I will not mark anything as accepted on your behalf.

## F. Not covered by this checklist (still open)
Real photos at scale, Arabic/French customer text, screen-reader test, WCAG audit, real rate-limit behaviour at the Cloudflare edge, email/SMS/push notifications (not built; need your approval), extra merchant roles (not built).
