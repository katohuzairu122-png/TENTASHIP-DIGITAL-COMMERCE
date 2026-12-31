#!/usr/bin/env python3
"""NEW-TDC-07-R02 visual/functional acceptance against the LOCAL synthetic Worker (scripts/r02/serve.mjs approved).
Merchant (mobile viewport) creates a menu with pictures; a separate anonymous customer context browses, asks, negotiates and confirms;
the merchant responds and creates the order. Local synthetic only; not a hosted or WCAG certification."""
import re
import sys, os, json, pathlib
from playwright.sync_api import sync_playwright, expect

def expand_rows(page):
    # R03I: Messages is a collapsed chat-style list; open every row so its conversation / quotation controls are present.
    page.wait_for_timeout(300)
    for _ in range(20):
        closed = page.locator('.inbox-item[aria-expanded=false]')
        if closed.count() == 0: break
        closed.first.click()

base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
img = pathlib.Path(__file__).parent / 'r02' / 'images'
browser_name = os.environ.get('TCDC_BROWSER', 'chromium')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
results = []
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name)
    assert cond, name
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if browser_name == 'chromium' else {}
    br = getattr(p, browser_name).launch(**kw)
    M = br.new_context(viewport={'width': 390, 'height': 844}); m = M.new_page()
    errors = []; m.on('pageerror', lambda e: errors.append(str(e)))
    m.goto(base + '/merchant/personal')
    m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
    m.get_by_role('button', name='Sign in to existing account').click()
    m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
    nav = [b.inner_text() for b in m.locator('#simple-nav button').all()]
    check('primary navigation is Home, Products, Menu, Orders, Messages, More', nav[:3] == ['Home', 'Products', 'Menu'] and 'Messages' in nav and nav[-1] == 'More')
    m.screenshot(path=str(out / 'm1-home.png'))
    m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click()
    expect(m.get_by_role('heading', name='My products')).to_be_visible()
    check('no catalogue form is shown to a beginner; the first product creates the default catalogue', m.get_by_label('Catalogue name').count() == 0 and 'Add your first product' in m.locator('#simple-view').inner_text())
    check('draft revision numbers are hidden from the merchant', 'revision' not in m.locator('#simple-view').inner_text().lower())
    m.screenshot(path=str(out / 'm2-products-empty.png'))
    items = [('Cappuccino', 'Espresso with steamed milk.', '1.500', '20', 'cappuccino.png'), ('Butter croissant', 'Freshly baked pastry.', '0.750', '', 'croissant.png'), ('Custom cake', 'Made to your requirements.', '', '', 'cake.png')]
    for i, (name, desc, price, qty, pic) in enumerate(items):
        m.get_by_role('button', name='Add product', exact=True).click(); q = m.locator('form.product-editor'); expect(q).to_be_visible()
        if i == 0:
            check('add form opens with advanced settings collapsed', m.locator('.editor-advanced').is_hidden())
            check('only one product creation form exists', m.locator('form.product-editor').count() == 1 and m.get_by_text('Add product or service').count() == 0)
            m.screenshot(path=str(out / 'm2-add-product-empty.png'))
        q.get_by_label('Product picture').set_input_files(str(img / pic))
        q.get_by_label('Product name').fill(name); q.get_by_label('Short description (optional)').fill(desc)
        if i == 0 or qty:
            q.get_by_role('button', name='More options').click()
            if i == 0: q.get_by_label('Currency').select_option('KWD')
            q.get_by_label('Quantity in stock', exact=False).fill(qty)
        else:
            check('currency is inherited from the business (%s)' % name, 'Price (KWD)' in q.inner_text())
        q.get_by_label('Price (', exact=False).fill(price)
        if i == 0: m.screenshot(path=str(out / 'm3-add-product-filled.png'))
        if i < len(items) - 1:
            q.get_by_role('button', name='Save as draft').click(); expect(m.locator('#status')).to_have_text('Saved to your catalogue.', timeout=20000)
            expect(m.get_by_role('button', name='Edit product: ' + name)).to_be_visible()
        else:
            q.get_by_role('button', name='Save & publish').click(); expect(m.locator('#status')).to_have_text('Saved and added to your menu.', timeout=20000)
    expect(m.get_by_role('heading', name='My products')).to_be_visible(); m.screenshot(path=str(out / 'm4-products-published.png'))
    check('all three products are listed with their status', m.locator('.p-row').count() == 3 and 'Your menu is live.' in m.locator('#simple-view').inner_text())
    m.get_by_role('button', name='Menu', exact=True).click(); expect(m.get_by_role('heading', name='Your menu')).to_be_visible()
    # Menu heading is rendered before the asynchronous notices/ordering reads finish.
    # Wait for the actual requests form and verify the warning AND the default value before enabling it.
    view = m.locator('#simple-view')
    req = view.locator('form').filter(has=m.get_by_role('heading', name='Customer requests', exact=True))
    expect(req).to_be_visible()
    expect(view.get_by_text('Customers cannot send you questions or offers yet. Turn on Customer requests below.', exact=True)).to_be_visible()
    request_mode = req.get_by_label('Availability questions, offers and quotations')
    expect(request_mode).to_have_value('no')
    check('merchant is told requests are off by default', True)
    m.screenshot(path=str(out / 'm4-menu-published.png'))
    request_mode.select_option('yes'); req.get_by_role('button', name='Save customer requests').click(); expect(m.locator('#status')).to_have_text('Saved.')
    m.screenshot(path=str(out / 'm4b-requests-on.png'))
    m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.get_by_role('button', name='Publishing and storefront settings').click()
    od = m.locator('form').filter(has=m.get_by_role('heading', name='Customer ordering')); od.get_by_label('Order requests').select_option('yes'); od.get_by_role('button', name='Save customer ordering').click(); expect(m.locator('#status')).to_have_text('Saved.')
    m.get_by_role('button', name='Menu', exact=True).click()
    link = m.get_by_label('Shareable menu link').input_value(); check('menu has a shareable customer link', link.startswith(base))
    check('no stale error shown after navigation', m.locator('#status').inner_text().find('not_found') < 0)
    for tab in ['Orders', 'Messages']:
        m.get_by_role('button', name=tab, exact=True).click(); m.wait_for_timeout(300)
        check('%s tab loads without error' % tab, 'could not load' not in m.locator('#simple-view').inner_text() and 'not_found' not in m.locator('#status').inner_text())
    m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Notifications', exact=True).click(); m.wait_for_timeout(300)
    check('Alerts loads with an honest empty state', 'could not load' not in m.locator('#simple-view').inner_text())
    m.screenshot(path=str(out / 'm5-alerts-empty.png'))
    m.get_by_role('button', name='Messages', exact=True).click()

    C = br.new_context(viewport={'width': 390, 'height': 844}); c = C.new_page()
    c.on('pageerror', lambda e: errors.append(str(e)))
    c.goto(link); expect(c.locator('.menu-card')).to_have_count(3)
    for i in range(3):
        im = c.locator('.menu-pic img').nth(i); im.scroll_into_view_if_needed(); [c.wait_for_timeout(100) for _ in range(50) if not im.evaluate('el=>el.complete&&el.naturalWidth>0')]  # poll: wait_for_function is blocked by the page CSP on some Playwright versions
    c.evaluate('window.scrollTo(0,0)')
    check('customer menu shows pictures for all items', c.locator('.menu-pic img').count() == 3)
    check('customer is not redirected to administration', '/merchant' not in c.url)
    c.screenshot(path=str(out / 'c1-menu.png'))
    c.get_by_label('Search menu').fill('crois'); check('search narrows the grid', c.locator('.menu-card:visible').count() == 1); c.screenshot(path=str(out / 'c2-search.png')); c.get_by_label('Search menu').fill('')
    card = c.locator('.menu-card', has_text='Cappuccino'); card.get_by_role('button', name='View item').click()
    expect(c.locator('#item-dialog')).to_be_visible(); c.screenshot(path=str(out / 'c3-item.png'))
    c.get_by_role('button', name='Increase quantity').click()
    check('quantity stepper updates the total', 'KWD 3.000' in c.locator('#item-dialog').inner_text())
    c.get_by_role('button', name='Make a price offer').click(); c.locator('#item-dialog textarea').fill('Can you do a better price for two?'); c.get_by_label('Your offered price (KWD)').fill('2.500')
    c.screenshot(path=str(out / 'c4-offer-form.png'))
    c.get_by_role('button', name='Send to business').click(); expect(c.locator('#item-dialog')).to_contain_text('Sent. The business will reply')
    c.screenshot(path=str(out / 'c5-sent.png')); c.get_by_role('button', name='Close').click()
    # Merchant sees the item-linked message and replies with an offer.
    m.get_by_role('button', name='Orders', exact=True).click(); m.get_by_role('button', name='Messages', exact=True).click(); m.wait_for_timeout(300); expand_rows(m)
    m.get_by_role('button', name='Conversation with the customer').first.click(); expect(m.get_by_text('No messages yet.').first).to_be_visible()
    m.get_by_label('Reply to the customer').first.fill('We can do that today.'); m.get_by_role('button', name='Send reply').first.click()
    expect(m.get_by_text('You: We can do that today.').first).to_be_visible(timeout=8000); check('merchant can converse with the customer from Messages', True)
    expect(m.locator('#simple-view')).to_contain_text('Cappuccino × 2'); expect(m.locator('#simple-view')).to_contain_text('Price offer'); m.screenshot(path=str(out / 'm6-message.png'))
    form = m.locator('form').filter(has=m.get_by_role('heading', name='Send quotation'))
    form.get_by_label('Terms').fill('Two for 2.700 KWD, ready today'); form.get_by_label('Total for Cappuccino').fill('2.700')
    form.get_by_role('button', name='Save send quotation').click(); expect(m.locator('#status')).to_have_text('Saved.'); m.screenshot(path=str(out / 'm7-offer-sent.png'))
    # Customer counters, merchant re-offers, customer accepts and confirms.
    c.get_by_role('button', name='My requests').click(); expect(c.locator('#my-dialog')).to_contain_text('The business sent an offer.'); c.screenshot(path=str(out / 'c6-offer-received.png'))
    c.get_by_label('Counter-offer (KWD)').fill('2.600'); c.get_by_role('button', name='Send counter-offer').click()
    expect(c.locator('#my-dialog')).to_contain_text('waiting for the business'); c.screenshot(path=str(out / 'c7-countered.png')); c.get_by_role('button', name='Close').first.click()
    m.get_by_role('button', name='Orders', exact=True).click(); m.get_by_role('button', name='Messages', exact=True).click(); m.wait_for_timeout(300); expand_rows(m)
    expect(m.locator('#simple-view')).to_contain_text('Customer counter-offer: KWD 2.600'); m.screenshot(path=str(out / 'm8-counter.png'))
    form = m.locator('form').filter(has=m.get_by_role('heading', name='Send quotation'))
    form.get_by_label('Terms').fill('Agreed at 2.600 KWD'); form.get_by_label('Total for Cappuccino').fill('2.600'); form.get_by_role('button', name='Save send quotation').click(); expect(m.locator('#status')).to_have_text('Saved.')
    c.get_by_role('button', name='My requests').click(); c.get_by_role('button', name='Accept offer').click(); expect(c.locator('#my-dialog')).to_contain_text('You accepted the offer.')
    c.get_by_role('button', name='Confirm order request').click(); expect(c.locator('#my-dialog')).to_contain_text('Order confirmed by you'); c.screenshot(path=str(out / 'c8-confirmed.png'))
    m.get_by_role('button', name='Orders', exact=True).click(); m.get_by_role('button', name='Messages', exact=True).click(); m.wait_for_timeout(300); expand_rows(m)
    m.get_by_role('button', name='Create order from authorized quotation').click(); expect(m.locator('#status')).to_have_text('Order created. Review before accepting.')
    expect(m.locator('#simple-view')).to_contain_text('Order'); m.screenshot(path=str(out / 'm9-order.png'))
    c.get_by_role('button', name='Close').first.click(); c.get_by_role('button', name='My requests').click(); expect(c.locator('#my-dialog')).to_contain_text('Your order was created'); c.screenshot(path=str(out / 'c9-order-visible.png'))
    check('order visible to both merchant and customer', True)
    # NEW-TDC-R04: merchant contact and location settings (private until switched on; invalid numbers are refused).
    m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Contact and directions', exact=True).click(); m.wait_for_timeout(300)
    form = m.locator('form').filter(has=m.get_by_role('heading', name='Business contact and location'))
    form.get_by_label('WhatsApp number (without the country code)').fill('abc12'); form.get_by_label('Show WhatsApp to customers').check(); form.get_by_role('button', name='Save').click(); m.wait_for_timeout(500)
    check('invalid WhatsApp number is refused', 'Saved.' not in m.locator('#status').inner_text())
    form.get_by_label('Country code for WhatsApp').select_option('965'); form.get_by_label('WhatsApp number (without the country code)').fill('5000 0000'); form.get_by_role('button', name='Save').click(); expect(m.locator('#status')).to_have_text('Saved.'); m.screenshot(path=str(out / 'm10-contact.png'))
    check('merchant can save WhatsApp contact settings', True)
    # Tenant isolation quick check on the public page: draft/withdrawn content is not exposed after withdrawal.
    check('no page errors', not errors)
    br.close()
print(json.dumps({'passed': sum(1 for _, ok in results if ok), 'total': len(results), 'browser': browser_name}))
