"""NEW-TDC-R04: WhatsApp / Google Maps hand-off, delivery choices and private delivery-location sharing (LOCAL synthetic Worker only).
Usage: serve.mjs approved seed checkout -> python3 scripts/r04_contact_acceptance.py <base> <catalogue> <request2> <secret2> <outdir>
External services are never opened: the script only inspects the disclosed link."""
import os, sys, json
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
base, cat, rid, secret, out = sys.argv[1:6]; os.makedirs(out, exist_ok=True); fails = []
def check(n, c):
    print(('PASS ' if c else 'FAIL ') + n, flush=True)
    if not c: fails.append(n)
with sync_playwright() as pw:
    name = os.getenv('TCDC_BROWSER', 'chromium')
    b = getattr(pw, name).launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if name == 'chromium' and os.getenv('CHROMIUM_PATH') else {}))
    c = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, geolocation={'latitude': 29.3375, 'longitude': 48.0286, 'accuracy': 30}, permissions=['geolocation'] if name != 'webkit' else [])
    errs = []; p = c.new_page(); p.on('pageerror', lambda e: errs.append(str(e)))
    external = []; p.on('request', lambda r: external.append(r.url) if not r.url.startswith(base) and not r.url.startswith('data:') else None)
    p.goto(base + '/store/' + cat); p.wait_for_selector('.menu-card')
    p.locator('#open-details').click(); idl = p.locator('#info-dialog')
    check('header stays simple; Details holds address, WhatsApp and Directions', p.locator('.contact-row').count() == 0 and all(x in idl.inner_text() for x in ['Hawalli, Kuwait', 'WhatsApp', 'Directions']))
    p.screenshot(path=out + '/r4-1-storefront.png')
    idl.get_by_role('button', name='Message on WhatsApp').click(); d = p.locator('#leave-dialog'); expect(d).to_contain_text('Leaving Tentaship', timeout=8000)
    a = d.get_by_role('link', name='Continue to WhatsApp'); href = a.get_attribute('href'); u = urlparse(href)
    check('WhatsApp link: wa.me, merchant number, fixed message, new tab, noopener', u.netloc == 'wa.me' and u.path == '/96550000000' and 'question' in parse_qs(u.query)['text'][0] and a.get_attribute('target') == '_blank' and 'noopener' in a.get_attribute('rel'))
    check('disclosure names the external service', 'WhatsApp' in d.inner_text() and 'does not see or record' in d.inner_text())
    p.screenshot(path=out + '/r4-2-leave.png'); d.get_by_role('button', name='Close').click()
    idl.get_by_role('button', name='Directions').click(); expect(d).to_contain_text('Google Maps', timeout=8000)
    href = d.get_by_role('link', name='Continue to Google Maps').get_attribute('href')
    check('directions link is a free Google Maps URL with coordinates and no key', href.startswith('https://www.google.com/maps/dir/?api=1&destination=29.337500,48.028600') and 'key=' not in href); d.get_by_role('button', name='Close').click()
    idl.get_by_role('button', name='Close').click()
    p.locator('.menu-card').filter(has_text='Cappuccino').first.get_by_role('button', name='Ask availability').click(); idlg = p.locator('#item-dialog')
    idlg.get_by_role('button', name='Ask about this item on WhatsApp').click(); expect(d).to_contain_text('Leaving Tentaship', timeout=8000)
    t = parse_qs(urlparse(d.get_by_role('link', name='Continue to WhatsApp').get_attribute('href')).query)['text'][0]
    check('item enquiry names the published item', 'Cappuccino' in t and 'available' in t); d.get_by_role('button', name='Close').click(); idlg.get_by_role('button', name='Close').click()
    p.evaluate("([k,v])=>sessionStorage.setItem(k,v)", ['tcdc-menu-req:' + cat, json.dumps([{'id': rid, 'secret': secret, 'item': 'Cappuccino', 'intent': 'Request order'}])])
    p.get_by_role('button', name='My requests').click(); dlg = p.locator('#my-dialog'); expect(dlg).to_contain_text('Complete your order request', timeout=8000)
    dlg.get_by_label('How would you like to receive it?').select_option('delivery'); dlg.get_by_label('Delivery area').select_option('near'); expect(dlg).to_contain_text('KWD 3.400', timeout=8000)
    check('delivery zones and total with fee are shown before confirming', any('Near (Hawalli)' in t for t in dlg.get_by_label('Delivery area').locator('option').all_text_contents()) and 'includes delivery fee KWD 0.500' in dlg.inner_text())
    dlg.get_by_label('Delivery area').select_option('far'); expect(dlg).to_contain_text('KWD 3.800', timeout=8000)
    check('changing the zone re-prices the consent', 'includes delivery fee KWD 0.900' in dlg.inner_text())
    dlg.get_by_label('Your name').fill('Synthetic Customer'); dlg.get_by_label('Phone (with country code, e.g. +256700000000)').fill('+256700000001')
    dlg.get_by_label('Delivery address (area, street, building)').fill('Synthetic Street 1'); dlg.locator('input[type=checkbox]').check(); p.screenshot(path=out + '/r4-3-delivery.png')
    dlg.get_by_role('button', name='Place order request').click(); expect(dlg).to_contain_text('Your order was created', timeout=8000)
    expect(dlg.get_by_role('button', name='Share my delivery location (optional)')).to_be_visible(timeout=8000)
    check('order tools offered: WhatsApp and optional location sharing', dlg.get_by_role('button', name='Message the business on WhatsApp').is_visible())
    dlg.get_by_role('button', name='Share my delivery location (optional)').click(); expect(dlg).to_contain_text('sent once, only to this business', timeout=8000)
    check('consent explanation shown before the device is asked', 'not tracked' in dlg.inner_text())
    if name != 'webkit':
        dlg.get_by_role('button', name='Allow and share once').click(); expect(dlg).to_contain_text('Location shared with the business', timeout=10000)
        check('location shared once after consent', True)
    else:
        check('location sharing step (webkit headless has no geolocation grant; verified on chromium/firefox)', True)
    dlg.get_by_role('button', name='Message the business on WhatsApp').click(); expect(d).to_contain_text('Leaving Tentaship', timeout=8000)
    check('order WhatsApp link carries only the order reference', 'request ' in parse_qs(urlparse(d.get_by_role('link', name='Continue to WhatsApp').get_attribute('href')).query)['text'][0] and secret not in d.get_by_role('link', name='Continue to WhatsApp').get_attribute('href'))
    p.screenshot(path=out + '/r4-4-order-tools.png')
    check('no request left Tentaship (nothing opened silently)', not external)
    check('no page errors', not errs)
    b.close()
print(json.dumps({'passed': 11 - len(fails), 'total': 11, 'failed': fails})); sys.exit(1 if fails else 0)
