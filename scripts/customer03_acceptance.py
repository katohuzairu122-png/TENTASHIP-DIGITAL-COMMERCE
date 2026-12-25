"""TCDC-UAT-01/02 customer transaction experience (LOCAL synthetic Worker only; loopback).
Usage: scripts/r02/serve.mjs approved seed checkout -> python3 scripts/customer03_acceptance.py <base> <business> <catalogue> <request> <secret> <outdir>"""
import os, sys, json, re
from playwright.sync_api import sync_playwright, expect
base, biz, cat, rid, secret, out = sys.argv[1:7]; os.makedirs(out, exist_ok=True); fails = []; n = [0]
def check(name, ok):
    n[0] += 1; print(('PASS ' if ok else 'FAIL ') + name, flush=True)
    if not ok: fails.append(name)
cred = {'email': 'r02-merchant@example.invalid', 'password': 'synthetic-r02-password'}
with sync_playwright() as pw:
    kind = os.getenv('TCDC_BROWSER', 'chromium')
    b = getattr(pw, kind).launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if kind == 'chromium' and os.getenv('CHROMIUM_PATH') else {}))
    for label, vp in (('mobile', {'width': 390, 'height': 844}), ('desktop', {'width': 1280, 'height': 900})):
        c = b.new_context(viewport=vp, device_scale_factor=2); errs = []; reqs = []; refs = []
        c.on('request', lambda r: reqs.append(r.url)); p = c.new_page(); p.on('pageerror', lambda e: (errs.append(str(e)), print('PAGEERROR', e, flush=True)))
        # Request created earlier through the real routes; the customer completes the checkout from the menu, which is how an order is made.
        p.goto(base + '/store/' + cat); p.wait_for_selector('.menu-card')
        s = secret if label == 'mobile' else '8' * 64
        r_id = rid if label == 'mobile' else os.environ.get('REQ2', rid)
        p.evaluate("([k,v])=>sessionStorage.setItem(k,v)", ['tcdc-menu-req:' + cat, json.dumps([{'id': r_id, 'secret': s, 'item': 'Cappuccino', 'intent': 'Request order'}])])
        # -- My Requests page (standalone) with the accepted quotation
        p.goto(base + '/track-request'); card = p.locator('#req-card'); expect(card).to_be_visible(timeout=10000)
        t = card.inner_text()
        check(label + ': My requests shows the business name', 'The Coffee House' in t)
        check(label + ': request shows the requested product and the quotation amount', 'Cappuccino' in t and ('2.900' in t or '2,900' in t or 'KWD' in t or 'KD' in t))
        check(label + ': status is a plain-language chip, not a raw state', p.locator('#req-card .chip').inner_text() in ('Accepted', 'Quotation received', 'Request sent'))
        if label == 'mobile': expect(card).to_contain_text('Business: Ready in ten minutes.')
        check(label + ': raw JSON is behind a collapsed Technical details section', not p.locator('#details').is_visible())
        check(label + ': reference/key recovery is secondary (collapsed)', not p.locator('#reference').is_visible())
        check(label + ': no fabricated reschedule control', p.get_by_role('button', name=re.compile('resched', re.I)).count() == 0)
        check(label + ': the tracking key is not in the address bar', secret not in p.url and '8' * 64 not in p.url)
        p.screenshot(path=f'{out}/c3-{label}-1-my-requests.png', full_page=True)
        # -- Complete the order from the menu dialog
        p.goto(base + '/store/' + cat); p.wait_for_selector('.menu-card'); p.get_by_role('button', name='My requests').click()
        dlg = p.locator('#my-dialog'); expect(dlg).to_contain_text('Complete your order request', timeout=8000)
        dlg.get_by_label('Your name').fill('Synthetic Customer'); dlg.get_by_label('Phone (with country code, e.g. +256700000000)').fill('+256700000000'); dlg.locator('input[type=checkbox]').check()
        dlg.get_by_role('button', name='Place order request').click(); expect(dlg).to_contain_text('Your order was created', timeout=8000)
        dlg.get_by_role('link', name='Track this order').click()
        # -- Order confirmation / tracking
        oc = p.locator('#order-card'); expect(oc).to_be_visible(timeout=10000)
        check(label + ': tracking opens directly (no reference/key form needed)', not p.locator('#reference').is_visible())
        ot = oc.inner_text()
        check(label + ': confirmation shows business, order reference, product, quantity and total', 'The Coffee House' in ot and 'Order #' in ot and 'Cappuccino' in ot and 'Quantity: 2' in ot and 'Order total' in ot)
        check(label + ': timeline maps the real state (received done, later steps not yet)', p.locator('#oc-timeline li.done').count() == 1 and 'Order received' in p.locator('#oc-timeline li.done').inner_text())
        check(label + ': cancellation offered while submitted', p.locator('#cancel').is_visible())
        expect(p.locator('#oc-contact')).to_be_visible(timeout=10000)
        check(label + ': WhatsApp contact is a plain wa.me link only when the business shares it', (p.locator('#oc-contact').get_attribute('href') or '').startswith('https://wa.me/'))
        check(label + ': secret is not in the URL or the page text', secret not in p.url and secret not in ot and '8' * 64 not in ot)
        check(label + ': page sends no referrer', p.locator('meta[name=referrer]').get_attribute('content') == 'no-referrer')
        p.screenshot(path=f'{out}/c3-{label}-2-order-confirmation.png', full_page=True)
        oid = re.search(r'full reference ([a-f0-9]{32})', ot).group(1)
        # -- Merchant accepts through the real route; customer refresh shows the new state; cancellation disappears
        ctx = c.request; tk = ctx.post(base + '/api/v1/auth/login', data=cred).json()['access_token']; H = {'Authorization': 'Bearer ' + tk}
        info = ctx.get(f'{base}/api/v1/businesses/{biz}/orders/{oid}', headers=H).json()
        br = info.get('branch_id') or ctx.get(f'{base}/api/v1/businesses/{biz}/orders', headers=H).json()['items'][0]['branch_id']
        tr = ctx.post(f'{base}/api/v1/businesses/{biz}/orders/{oid}/transition', headers=H, data={'state': 'accepted', 'branch_id': br, 'expected_revision': info['revision']})
        check(label + ': merchant accepted via the existing transition route', tr.status == 200)
        p.reload(); expect(p.locator('#oc-chip')).to_have_text('Confirmed', timeout=10000)
        check(label + ': timeline advances and cancellation is no longer offered', p.locator('#oc-timeline li.done').count() == 2 and not p.locator('#cancel').is_visible())
        p.screenshot(path=f'{out}/c3-{label}-3-order-confirmed.png', full_page=True)
        p.get_by_role('button', name='View receipt').click(); expect(p.locator('#rc-kv')).to_contain_text('Reference', timeout=10000)
        check(label + ': receipt card shows reference, total and merchant-reported (never verified) payment', 'not verified by Tentaship' in p.locator('#rc-kv').inner_text() and p.locator('#rc-kv dt').count() >= 5)
        p.screenshot(path=f'{out}/c3-{label}-3b-receipt.png', full_page=True)
        # -- Customer payment summary
        p.get_by_role('link', name='View payment summary').click(); pay = p.locator('#pay-card'); expect(pay.locator('#pay-rows')).to_be_visible(timeout=10000)
        pt = pay.inner_text()
        check(label + ': payment summary shows subtotal, total, method and status', 'Product subtotal' in pt and 'Total amount' in pt and 'Payment method' in pt and 'Awaiting payment' in pt)
        check(label + ': says Tentaship has not processed funds and is not a tax invoice', 'has not processed any funds' in pt and 'not a tax invoice' in pt)
        check(label + ': no merchant credential or business-id fields on the customer page', p.locator('#business, #key, #load, input[type=password]').count() == 0)
        p.screenshot(path=f'{out}/c3-{label}-4-payment-summary.png', full_page=True)
        # -- Navigation
        navt = p.locator('#customer-nav').inner_text().split()
        check(label + ': consistent Home / Explore / Orders / Requests / Account navigation', navt == ['Home', 'Explore', 'Orders', 'Requests', 'Account'])
        p.get_by_role('link', name='Requests').click(); expect(p.locator('#myreq')).to_be_visible(timeout=10000)
        check(label + ': nav reaches My requests', '/track-request' in p.url)
        # -- merchant finance URL no longer shows credential forms
        p.goto(base + '/merchant/finance'); check(label + ': /merchant/finance has no credential fields and points to the dashboard', p.locator('input').count() == 0 and p.get_by_role('link', name='Open my business dashboard').count() == 1)
        # -- direct links remain: the menu opens without any account
        p.goto(base + '/store/' + cat); check(label + ': direct menu link still opens the menu anonymously', p.locator('.menu-card').count() > 0)
        check(label + ': no secret in any request URL', not any(secret in u or '8' * 64 in u for u in reqs))
        check(label + ': no page errors', not errs); c.close()
    b.close()
print(json.dumps({'passed': n[0] - len(fails), 'total': n[0], 'failed': fails})); sys.exit(1 if fails else 0)
