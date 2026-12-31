#!/usr/bin/env python3
"""TCDC-UAT-04 Batch 2 acceptance (04D stock list, 04F contact/directions, 04G order filters, 04H messages) against the LOCAL synthetic Worker.
Usage: scripts/uat04_batch2_run.sh <evidence-dir> [browsers...]. Local synthetic only; not hosted, real-device or WCAG certification."""
import sys, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
engine = os.environ.get('TCDC_BROWSER', 'chromium')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
def check(name, cond):
    print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def no_overflow(pg): return pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if engine == 'chromium' else {}
    br = getattr(p, engine).launch(**kw); errors = []
    for width, height in ((360, 740), (1280, 800)):
        ctx = br.new_context(viewport={'width': width, 'height': height}, geolocation={'latitude': 0.347596, 'longitude': 32.582520}, permissions=['geolocation'] if engine == 'chromium' else [])
        m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        m.goto(base + '/merchant/personal')
        m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
        m.get_by_role('button', name='Sign in to existing account').click(); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
        # 04H: unified messages with counts, "Needs reply" and "History"
        m.get_by_role('button', name='Messages', exact=True).click(); expect(m.get_by_role('heading', name='Messages')).to_be_visible()
        expect(m.locator('.inbox-menu button[data-filter=history]')).to_have_text(re.compile(r'\(\d+\)$'), timeout=15000)
        labels = [b.inner_text() for b in m.locator('.inbox-menu button[data-filter]').all()]
        check('%d: message filters show counts, Needs reply and History' % width, any(l.startswith('Needs reply (') for l in labels) and any(l.startswith('History (') for l in labels) and all(re.search(r'\(\d+\)$', l) for l in labels))
        m.locator('.inbox-burger').click(); m.locator('.inbox-menu button[data-filter=history]').click(); m.locator('.inbox-burger').click(); expect(m.locator('.inbox-menu button[data-filter=history][aria-pressed=true]')).to_be_visible()
        check('%d: messages fit the viewport' % width, no_overflow(m))
        # 04G: order filters, plain labels, automatic refresh wording, no made-to-order control without such orders
        m.get_by_role('button', name='Orders', exact=True).click(); expect(m.get_by_role('heading', name='Orders')).to_be_visible()
        names = [b.inner_text() for b in m.locator('.order-filters button').all()]
        check('%d: order filters All/New/Confirmed/Processing/Completed/Cancelled with counts' % width, [re.sub(r' \(\d+\)$', '', n) for n in names] == ['All', 'New', 'Confirmed', 'Processing', 'Completed', 'Cancelled'])
        check('%d: orders promise automatic refresh' % width, 'refreshes by itself' in m.locator('#simple-view').inner_text())
        check('%d: made-to-order control is hidden when no order needs it' % width, m.get_by_role('button', name=re.compile('made-to-order|production', re.I)).count() == 0)
        m.locator('.order-filters button[data-filter=cancelled]').click(); expect(m.locator('.order-filters button[data-filter=cancelled][aria-pressed=true]')).to_be_visible()
        check('%d: orders fit the viewport' % width, no_overflow(m))
        # 04F: contact and directions
        m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Contact and directions', exact=True).click()
        expect(m.get_by_role('heading', name='Contact and directions')).to_be_visible()
        cc = m.get_by_label('Country code for WhatsApp'); wa = m.get_by_label('WhatsApp number (without the country code)')
        check('%d: WhatsApp has a country-code selector and a digits-only number field' % width, cc.is_visible() and wa.get_attribute('type') == 'tel' and wa.get_attribute('autocomplete') == 'off')
        cc.select_option('256'); wa.fill('12abc'); m.get_by_role('button', name='Save').first.click()
        expect(m.locator('#status')).to_contain_text('digits only', timeout=15000)
        check('%d: an invalid number is rejected with a clear message' % width, True)
        wa.fill('700 123 456'); m.get_by_label('Show WhatsApp to customers').check()
        m.get_by_role('button', name='Add or update map pin').click()
        grab = m.get_by_role('button', name='Capture current position'); check('%d: capturing a position needs explicit consent first' % width, grab.get_attribute('aria-disabled') == 'true')
        m.get_by_label(re.compile('I agree to save this device')).check(); check('%d: consent enables capture' % width, grab.get_attribute('aria-disabled') == 'false')
        if engine == 'chromium':
            grab.click(); expect(m.locator('form p', has_text='A map pin is saved')).to_be_visible(timeout=15000)
            m.get_by_role('button', name='Remove map pin').click(); expect(m.locator('form p', has_text='No map pin yet')).to_be_visible()
        m.get_by_role('button', name='Save').first.click(); expect(m.locator('#status')).not_to_contain_text('digits only', timeout=15000)
        check('%d: contact page fits the viewport' % width, no_overflow(m)); m.screenshot(path=str(out / ('contact-%d.png' % width)))
        # 04D: compact searchable stock list. A product with tracked stock is created through the normal editor first.
        m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.get_by_role('button', name='Add product', exact=True).click()
        q = m.locator('form.product-editor'); q.get_by_label('Product name').fill('Batch2 Sandals')
        q.get_by_role('button', name='More options').click(); q.get_by_label('Currency').select_option('UGX'); q.get_by_label('Quantity in stock', exact=False).fill('5')
        q.get_by_label('Price (', exact=False).fill('150000'); q.get_by_role('button', name='Save as draft').click()
        expect(m.locator('#status')).to_have_text('Saved to your catalogue.', timeout=20000)
        m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Stock and availability', exact=True).click()
        expect(m.locator('.stock-row').first).to_be_visible(timeout=20000)
        check('%d: stock search exists' % width, m.get_by_label('Search products').is_visible())
        row = m.locator('.stock-row').first
        check('%d: tracking section is collapsed behind a button' % width, m.get_by_role('button', name='Start tracking a product').count() == 1)
        check('%d: a stock row shows name, available count and a status chip' % width, 'available' in row.inner_text() and row.locator('.chip').count() == 1)
        check('%d: adjustment form stays hidden until requested' % width, row.get_by_label('On hand').count() == 0 or not row.get_by_label('On hand').is_visible())
        row.get_by_role('button', name='Adjust stock').click(); expect(row.get_by_label('On hand')).to_be_visible()
        row.get_by_label('On hand').fill('-1'); row.get_by_label('Reason').fill('test'); row.get_by_role('button', name='Save').first.click()
        expect(m.locator('#status')).not_to_have_text('', timeout=15000)
        check('%d: negative stock is refused' % width, 'Stock updated' not in m.locator('#status').inner_text())
        m.get_by_label('Search products').fill('zzzz-no-match'); expect(m.get_by_text('No products match your search.')).to_be_visible()
        m.get_by_label('Search products').fill('')
        check('%d: stock list fits the viewport' % width, no_overflow(m)); m.screenshot(path=str(out / ('stock-%d.png' % width)))
        ctx.close()
    check('no page errors', not errors)
    br.close()
