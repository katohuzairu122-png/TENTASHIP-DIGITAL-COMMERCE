#!/usr/bin/env python3
"""TCDC-UAT-04 Batch 3 acceptance (04J review actions, 04K storefront, 04L pictures, 04M responsive preview, 04N basket wording) on LOCAL synthetic Workers.
Usage: scripts/uat04_batch3_run.sh <evidence-dir> [browsers...]. Local synthetic only; not hosted, real-device or WCAG certification."""
import sys, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
base_ok, base_new, out = sys.argv[1], sys.argv[2], pathlib.Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
engine = os.environ.get('TCDC_BROWSER', 'chromium'); img = pathlib.Path('scripts/r02/images')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
def check(name, cond):
    print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def no_overflow(pg): return pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
def open_workspace(m, base):
    m.goto(base + '/merchant/personal'); m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
    m.get_by_role('button', name='Sign in to existing account').click(); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
def add_product(m):
    m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.get_by_role('button', name='Add product', exact=True).click()
    q = m.locator('form.product-editor'); q.get_by_label('Product picture').set_input_files(str(img / 'cappuccino.png'))
    q.get_by_label('Product name').fill('Cappuccino'); q.get_by_role('button', name='More options').click(); q.get_by_label('Currency').select_option('UGX')
    q.get_by_label('Price (', exact=False).fill('150000'); q.get_by_role('button', name='Save as draft').click()
    expect(m.locator('#status')).to_have_text('Saved to your catalogue.', timeout=20000)
def open_preview(m):
    m.get_by_role('button', name='Preview menu').click(); expect(m.locator('iframe.preview-frame')).to_be_visible(timeout=20000)
    return m.frame_locator('iframe.preview-frame')
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if engine == 'chromium' else {}
    br = getattr(p, engine).launch(**kw); errors = []
    for width, height in ((360, 740), (1280, 800)):
        # --- approved business: storefront, pictures, responsive preview ---
        ctx = br.new_context(viewport={'width': width, 'height': height}); m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        open_workspace(m, base_ok); add_product(m)
        fr = open_preview(m); expect(fr.locator('.menu-card').first).to_be_visible(timeout=20000)
        expect(fr.locator('.menu-pic canvas').first).to_be_visible(timeout=20000)
        check('%d: preview shows the uploaded picture, not an initials placeholder' % width, fr.locator('.menu-pic canvas').count() >= 1 and fr.locator('.menu-card .ph').count() == 0)
        check('%d: price is grouped like UGX 150,000' % width, 'UGX 150,000' in fr.locator('.menu-card').first.inner_text())
        body = fr.locator('body').inner_text()
        check('%d: payment wording is not repeated on the menu page' % width, len(re.findall(r'(?i)no payment|payment is taken', body)) == 0)
        check('%d: bottom navigation offers Menu, Basket, Requests and Details' % width, all(fr.locator('.bottom-nav button', has_text=t).count() == 1 for t in ('Menu', 'Basket', 'Requests', 'Details')))
        check('%d: page content is not hidden behind the bottom navigation' % width, fr.locator('body').evaluate('b=>parseFloat(getComputedStyle(b).paddingBottom)>=56'))
        frame = m.locator('iframe.preview-frame')
        m.get_by_role('button', name='Mobile', exact=True).click(); wm = frame.evaluate('e=>getComputedStyle(e).width')
        m.get_by_role('button', name='Desktop', exact=True).click(); wd = frame.evaluate('e=>getComputedStyle(e).width')
        check('%d: Desktop and Mobile previews use different layouts (%s vs %s)' % (width, wd, wm), wm == '390px' and wd != wm)
        check('%d: preview fits the viewport' % width, no_overflow(m)); m.screenshot(path=str(out / ('preview-%d.png' % width)))
        m.get_by_role('button', name='Keep editing').click(); expect(m.get_by_role('heading', name='My products')).to_be_visible()
        # the preview must not publish anything
        check('%d: previewing publishes nothing' % width, 'not published yet' in m.locator('#simple-view').inner_text())
        ctx.close()
        # --- business that still needs its first approval: review actions are reachable from the preview (a submission is one-shot, so only at the first width) ---
        if width != 360: continue
        ctx = br.new_context(viewport={'width': width, 'height': height}); m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        open_workspace(m, base_new); add_product(m); fr = open_preview(m)
        check('%d: preview explains the one-time approval in plain words' % width, m.get_by_text('one-time approval').count() >= 1)
        subs = m.get_by_role('button', name=re.compile(r'^Submit (business|menu) for review$'))
        check('%d: review can be submitted straight from the preview' % width, subs.count() >= 1)
        subs.first.click(); expect(m.locator('#status')).to_contain_text('Submitted', timeout=20000)
        check('%d: nothing was published by submitting for review' % width, 'not published yet' in m.locator('#simple-view').inner_text() or m.get_by_text('Review status').count() >= 1)
        check('%d: review screen fits the viewport' % width, no_overflow(m)); m.screenshot(path=str(out / ('review-%d.png' % width)))
        ctx.close()
    check('no page errors', not errors)
    br.close()
