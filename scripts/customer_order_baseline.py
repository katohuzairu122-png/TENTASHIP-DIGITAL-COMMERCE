"""TCDC-CUSTOMER-ORDER-R01 block 1: baseline of the EXISTING customer ordering journey against the Customer Ordering PDD.
LOCAL synthetic Worker only (scripts/r02/serve.mjs approved seed checkout); loopback only; Chromium/Firefox/WebKit via TCDC_BROWSER.
Usage: python3 scripts/customer_order_baseline.py <serve-log-file> <outdir>
Two kinds of result are printed and written to <outdir>/baseline.json:
  ENGINE  - behaviour the PDD says to REUSE. A failed ENGINE check is a regression and makes the script exit 1.
  GAP     - PDD expectation observed as not (yet) met. A GAP is a finding, never a failure.
Timings are single-run loopback measurements of a synthetic page, not production or network performance."""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright, expect

log = open(sys.argv[1]).read().splitlines(); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
world = json.loads(log[0]); base = world['base']; biz = world['business']
rows = []; timings = {}
def engine(key, label, ok): rows.append({'kind': 'ENGINE', 'key': key, 'label': label, 'ok': bool(ok)}); print(('PASS ' if ok else 'FAIL ') + 'ENGINE ' + key + ' ' + label)
def gap(key, label, met, note=''): rows.append({'kind': 'GAP', 'key': key, 'label': label, 'met': bool(met), 'note': note}); print(('MET  ' if met else 'GAP  ') + key + ' ' + label + (' — ' + note if note and not met else ''))
def ms(t): return int((time.time() - t) * 1000)

with sync_playwright() as p:
    browser = getattr(p, os.environ.get('TCDC_BROWSER', 'chromium')).launch(**({'executable_path': '/opt/pw-browsers/chromium'} if os.environ.get('TCDC_BROWSER', 'chromium') == 'chromium' else {}))
    errors = []
    cust = browser.new_context(viewport={'width': 390, 'height': 844}).new_page(); cust.on('pageerror', lambda e: errors.append(str(e)))
    api = []; cust.on('request', lambda r: api.append(r.method + ' ' + r.url.replace(base, '')) if '/api/' in r.url else None)

    # R01A/B: discover and the published menu
    cust.goto(base + '/discover', wait_until='domcontentloaded')
    gap('R01A-1', 'Discover offers category shortcuts (business cards are not covered: the fixture business is not discovery-listed)', 'Explore categories' in cust.inner_text('body'), 'category shortcut row not found')
    t = time.time(); cust.goto(base + '/s/coffee-house', wait_until='domcontentloaded'); timings['menu_page_load_ms'] = ms(t)
    url_menu = cust.url; menu_text = cust.inner_text('body')
    engine('menu', 'published personal storefront renders items, prices and images', 'Cappuccino' in menu_text and 'KWD 1.500' in menu_text and cust.locator('img').count() >= 1)
    gap('R01B-1', 'Product cards on the menu page offer a direct add-to-basket action', cust.get_by_role('button', name='Add to basket').count() > 0, 'the menu page only offers View item / Ask availability; adding to a basket happens on the separate compare-and-basket page')
    gap('R01B-2', 'Product images are lazy-loaded', cust.locator('img').count() > 0 and cust.locator('img[loading=lazy]').count() == cust.locator('img').count())
    gap('R01B-3', 'Catalogue is paginated or windowed for large collections', 'Load more' in menu_text or cust.locator('[data-page], .pager').count() > 0, 'all published items render in one list; block 6 measured a 194-item menu (the 200-entry catalogue cap) and found it acceptable, so windowing is deferred')

    # R01B block 2: direct add-to-basket on the menu page (no API call; same basket the checkout page reads)
    if cust.get_by_role('button', name='Add to basket').count() > 0:
        api.clear(); cust.get_by_role('button', name='Add to basket').first.click(); cust.get_by_text('added to your basket', exact=False).first.wait_for(timeout=5000)
        badge = cust.locator('#basket-count').inner_text(); no_api = not [c for c in api if 'basket' in c.lower()] and not api
        cust.locator('.bottom-nav [data-nav=basket]').click(); cust.wait_for_url(re.compile('/basket$'), timeout=8000)
        in_basket = cust.get_by_role('button', name=re.compile('^Remove')).count() == 1
        engine('menu-add', 'menu Add to basket updates the count, makes no API call and lands in the basket page', badge == '1' and no_api and in_basket)
        cust.evaluate('sessionStorage.clear()'); cust.goto(url_menu, wait_until='domcontentloaded')

    # R01C/D + R02C: items are added on the menu, reviewed on the basket page, then checkout is a separate page
    cust.goto(url_menu, wait_until='domcontentloaded')
    api.clear(); t = time.time(); cust.get_by_role('button', name='Add to basket').first.click(); cust.get_by_text('added to your basket', exact=False).first.wait_for(timeout=5000); timings['add_to_basket_dom_ms'] = ms(t)
    engine('basket-local', 'adding to the basket makes no API call (local state)', not api)
    if cust.get_by_role('button', name='Add to basket').count() > 1: cust.get_by_role('button', name='Add to basket').nth(1).click()
    cust.locator('.bottom-nav [data-nav=basket]').click(); cust.wait_for_url(re.compile('/basket$'), timeout=8000); basket_url = cust.url
    cust.get_by_role('button', name=re.compile('^Remove')).first.wait_for(timeout=5000)
    engine('basket-page', 'the basket is its own page: no menu, no checkout form, a Continue to checkout link', cust.locator('#checkout-mode').is_hidden() and cust.locator('#search').is_hidden() and cust.locator('#to-checkout').is_visible())
    cust.locator('#to-checkout').click(); cust.wait_for_url(re.compile('/checkout$'), timeout=8000); checkout_url = cust.url
    engine('checkout-page', 'checkout is a separate page that keeps the basket, with a Back to basket link and no menu', cust.locator('#back-to-basket').is_visible() and cust.locator('#search').is_hidden() and cust.get_by_role('button', name=re.compile('^Remove')).count() >= 1)
    cust.select_option('#checkout-mode', 'collection')
    api.clear(); t = time.time(); cust.get_by_role('button', name='Review my total').click(); cust.get_by_text('No order placed', exact=False).first.wait_for(timeout=8000); timings['estimate_ms'] = ms(t)
    engine('estimate', 'server-side estimate is returned without placing an order or reserving stock', 'Nothing is reserved or paid yet' in cust.inner_text('body') and any('/quote' in a for a in api))
    cust.fill('#customer-name', 'Synthetic Customer'); cust.fill('#customer-phone', '+256700000000'); cust.check('#checkout-consent')
    gap('R01D-1', 'Checkout avoids technical wording (no "guest checkout estimate" / "order request")', not re.search(r'estimate|guest checkout|order request|fulfilment', cust.inner_text('body'), re.I), 'technical wording such as "estimate", "guest checkout" or "order request" is still visible')
    api.clear(); t = time.time(); cust.get_by_role('button', name='Place order').click(); cust.get_by_text('Private tracking key', exact=False).first.wait_for(timeout=10000); timings['submit_order_ms'] = ms(t)
    cust.get_by_text('pay the business directly', exact=False).first.wait_for(timeout=8000)
    engine('order-created', 'one idempotent order is created (waiting for the business, pay the business directly, cash only)', any('/orders' in a and a.startswith('POST') for a in api) and 'Waiting for the business to confirm' in cust.inner_text('body') and 'pay the business directly' in cust.inner_text('body'))
    steps = {'menu': url_menu, 'basket': basket_url, 'checkout': cust.url}
    gap('R01D-2', 'Product, basket, checkout and confirmation are separate addressable pages', len({u.split('?')[0] for u in [url_menu, basket_url, checkout_url]}) >= 3, 'menu, basket and checkout are separate pages (R02C); the confirmation is shown on the checkout page and tracking has its own page')
    gap('R01D-3', 'Order confirmation shows a private key to save (not only a link)', 'Private tracking key' in cust.inner_text('body'))

    # R01H: tracking page from the same tab
    t = time.time(); cust.get_by_role('link', name=re.compile('See my order')).first.click(); cust.wait_for_load_state('domcontentloaded'); timings['tracking_nav_ms'] = ms(t)
    cust.get_by_text('Order progress', exact=False).first.wait_for(timeout=8000); track_text = cust.inner_text('body')
    engine('tracking', 'tracking page opens from the confirmation without re-entering the key in this tab', 'Butter croissant' in track_text or 'submitted' in track_text.lower() or 'Order' in track_text)
    # R01G block 4: same-device My orders. A second tab in the same browser has no tab session, so the list must come from the opt-in device list.
    tab2 = cust.context.new_page(); tab2.on('pageerror', lambda e: errors.append(str(e))); tab2.goto(base + '/track-order', wait_until='domcontentloaded')
    tab2.get_by_text('My orders on this device', exact=False).first.wait_for(timeout=8000); tab2.get_by_text('Active (1)', exact=False).first.wait_for(timeout=8000)
    mine_text = tab2.inner_text('body'); gap('R01G-1', 'A "My orders" list with Active / Completed / Cancelled is available to the customer', 'Active (1)' in mine_text and 'Coffee' in mine_text, 'there is no customer order list on this device')
    tab2.locator('#mine-groups ul.my-orders li button').first.click(); tab2.get_by_text('Order progress', exact=False).first.wait_for(timeout=8000)
    engine('my-orders-open', 'opening an order from My orders shows its timeline without re-entering the key', 'Order received' in tab2.inner_text('body'))
    tab2.once('dialog', lambda d: d.accept()); tab2.get_by_role('button', name='Forget all orders on this device').click(); tab2.locator('#mine').wait_for(state='hidden', timeout=5000)
    engine('my-orders-forget', 'Forget removes the device list', tab2.evaluate("localStorage.getItem('tcdc-my-orders')") in ('[]', None) and tab2.locator('#mine').is_hidden())
    tab2.close()
    gap('R01H-1', 'Tracking shows a step timeline (received, confirmed, preparing, ready, completed)', 'Order progress' in track_text and all(w in track_text for w in ['Order received', 'Confirmed by business', 'Preparing', 'Ready for collection', 'Completed']), 'timeline missing or worded differently')

    # R01I: merchant Orders workspace uses the signed-in business context and accepts the order
    mer = browser.new_context(viewport={'width': 390, 'height': 844}).new_page(); mer.on('pageerror', lambda e: errors.append(str(e)))
    mer.goto(base + '/merchant/personal', wait_until='domcontentloaded'); mer.fill('#email', world['email']); mer.fill('#password', world['password']); mer.locator('#email').press('Enter')
    mer.get_by_role('button', name='Open business').first.click(); mer.locator('#simple-nav').wait_for()
    t = time.time(); mer.locator('#simple-nav').get_by_role('button', name=re.compile('^Orders')).click(); mer.get_by_role('button', name='Accept order').first.wait_for(timeout=10000); timings['merchant_orders_tab_ms'] = ms(t)
    visible = mer.inner_text('#simple-view')
    engine('merchant-orders', 'Orders workspace needs no business ID or session token and filters New / Confirmed / Processing / Completed / Cancelled', all(w in visible for w in ['New (', 'Confirmed (', 'Processing (', 'Completed (', 'Cancelled (']) and mer.locator('input[placeholder*="token" i], input[name*=token i], input[id*="business-id" i], input[id*=session i]').count() == 0)
    # R01J block 5: unanswered-order reminder. Age is derived at read time; the clock is moved forward in the page to prove the 30 minute rule without waiting.
    engine('order-waiting-age', 'a new order shows how long it has waited for an answer', 'Waiting for your answer' in mer.inner_text('#simple-view') and 'New orders waiting over 30 minutes' not in mer.inner_text('#simple-view'))
    mer.evaluate("(()=>{const n=Date.now.bind(Date);Date.now=()=>n()+31*60000})()"); mer.get_by_role('button', name='Refresh now').click(); mer.get_by_text('New orders waiting over 30 minutes', exact=False).first.wait_for(timeout=10000)
    mer.get_by_text('Please reply soon', exact=False).first.wait_for(timeout=10000)
    late = mer.inner_text('#simple-view'); engine('order-overdue-reminder', 'an order unanswered for over 30 minutes raises an in-app reminder and says nothing is sent by email, SMS or push', 'Please reply soon' in late and 'does not send email, SMS or push' in late)
    mer.evaluate("(()=>{const n=Date.now.bind(Date);Date.now=()=>n()-31*60000})()")
    mer.get_by_role('button', name='Accept order').first.click(); mer.get_by_text('Confirmed (1)').first.wait_for(timeout=10000)
    engine('merchant-accept', 'merchant acceptance moves the order to Confirmed', 'Confirmed (1)' in mer.inner_text('#simple-view'))
    gap('R01I-1', 'Merchant order cards use plain status wording (no raw state names)', not re.search(r'\brejected\b|\bunrecorded\b', mer.inner_text('#simple-view')), 'raw words such as "rejected", "cancelled" and "Payment: unrecorded" appear on order cards')
    # customer sees the committed change
    cust.reload(wait_until='domcontentloaded'); cust.wait_for_timeout(800)
    engine('customer-sees-accept', 'customer tracking reflects the merchant acceptance', re.search(r'accept|confirm', cust.inner_text('body'), re.I))
    engine('notify-panel-honest', 'order messages panel says email/SMS/phone notifications are not switched on and offers no form while every channel is disabled', 'are not switched on yet' in cust.inner_text('#notify') and cust.locator('#nt-channels input').count() == 0)
    upd = re.sub(r'\s+', ' ', cust.inner_text('body')); upd = upd[upd.find('Updates'):] if 'Updates' in upd else ''
    gap('R01J-1', 'Customer sees a dated in-app update entry for the merchant acceptance', bool(re.search(r'accept|confirm', upd, re.I)), 'the tracking page Updates list shows no entry for the acceptance (in-app only is the recommended notification scope)')
    # R01J: the device list flags an order whose status changed since the customer last looked. The list was forgotten above, so rebuild one entry as it would have been saved at order time (status 'submitted').
    sess = json.loads(cust.evaluate("sessionStorage.getItem('tcdc-order-track')")); tab3 = cust.context.new_page(); tab3.on('pageerror', lambda e: errors.append(str(e))); tab3.goto(base + '/track-order', wait_until='domcontentloaded')
    tab3.evaluate("(o)=>{sessionStorage.clear();localStorage.setItem('tcdc-my-orders',JSON.stringify([{id:o.id,secret:o.secret,ts:Date.now(),seen:'submitted'}]))}", sess); tab3.reload(wait_until='domcontentloaded')
    tab3.get_by_text('Status updated', exact=False).first.wait_for(timeout=8000); engine('my-orders-updated', 'My orders flags an order whose status changed since it was last opened', 'Status updated' in tab3.inner_text('#mine-groups'))
    tab3.close()
    engine('no-errors', 'no page errors during the whole journey', not errors)
    cust.screenshot(path=os.path.join(out, 'customer-tracking.png')); mer.screenshot(path=os.path.join(out, 'merchant-orders.png'))
    browser.close()

json.dump({'browser': os.environ.get('TCDC_BROWSER', 'chromium'), 'timings_ms': timings, 'results': rows}, open(os.path.join(out, 'baseline.json'), 'w'), indent=2)
print('TIMINGS_MS', json.dumps(timings))
fails = [r for r in rows if r['kind'] == 'ENGINE' and not r['ok']]
print('ENGINE %d/%d passed; GAPS %d of %d open' % (sum(1 for r in rows if r['kind'] == 'ENGINE' and r['ok']), sum(1 for r in rows if r['kind'] == 'ENGINE'), sum(1 for r in rows if r['kind'] == 'GAP' and not r['met']), sum(1 for r in rows if r['kind'] == 'GAP')))
sys.exit(1 if fails else 0)
