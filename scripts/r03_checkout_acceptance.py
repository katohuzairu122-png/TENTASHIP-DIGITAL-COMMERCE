"""NEW-TDC-R03: customer accepted-quotation checkout on a bound personal storefront (LOCAL synthetic Worker only).
Usage: serve.mjs approved seed checkout -> python3 scripts/r03_checkout_acceptance.py <base> <catalogue> <request> <secret> <outdir>"""
import os, sys, json
from playwright.sync_api import sync_playwright, expect
base, cat, rid, secret, out = sys.argv[1:6]; os.makedirs(out, exist_ok=True); fails = []
def check(n, c):
    print(('PASS ' if c else 'FAIL ') + n, flush=True)
    if not c: fails.append(n)
with sync_playwright() as pw:
    b = getattr(pw, os.getenv('TCDC_BROWSER', 'chromium')).launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if os.getenv('TCDC_BROWSER', 'chromium') == 'chromium' and os.getenv('CHROMIUM_PATH') else {}))
    c = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2); errs = []
    p = c.new_page(); p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(base + '/store/' + cat); p.wait_for_selector('.menu-card')
    p.evaluate("([k,v])=>sessionStorage.setItem(k,v)", ['tcdc-menu-req:' + cat, json.dumps([{'id': rid, 'secret': secret, 'item': 'Cappuccino', 'intent': 'Request order'}])])
    p.get_by_role('button', name='My requests').click()
    dlg = p.locator('#my-dialog'); expect(dlg).to_contain_text('Complete your order request', timeout=8000)
    check('checkout form offered for the accepted quotation (no dead end)', True)
    check('no price-confusing wording: cash, no online payment', 'No payment is taken online' in dlg.inner_text())
    check('merchant message is shown to the customer', 'Business: Ready in ten minutes.' in dlg.inner_text())
    dlg.get_by_label('Write a message to the business').fill('Thank you, see you soon'); dlg.get_by_role('button', name='Send message').click()
    expect(dlg).to_contain_text('You: Thank you, see you soon', timeout=8000)
    check('customer message appears in the thread', True)
    p.screenshot(path=out + '/r3-1-checkout-form.png')
    dlg.get_by_label('Your name').fill('Synthetic Customer'); dlg.get_by_label('Phone (with country code, e.g. +256700000000)').fill('+256700000000'); dlg.locator('input[type=checkbox]').check()
    dlg.get_by_role('button', name='Place order request').click()
    expect(dlg).to_contain_text('Your order was created', timeout=8000); p.screenshot(path=out + '/r3-2-created.png')
    check('order created and shown to the customer', True)
    check('contact data is not echoed back', '+256700000000' not in dlg.inner_text())
    check('no page errors', not errs)
    b.close()
print(json.dumps({'passed': 7 - len(fails), 'total': 7, 'failed': fails})); sys.exit(1 if fails else 0)
