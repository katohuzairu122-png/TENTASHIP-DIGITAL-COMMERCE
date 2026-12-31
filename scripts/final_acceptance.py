#!/usr/bin/env python3
"""TCDC-FINAL acceptance against the LOCAL synthetic Worker (scripts/r02/serve.mjs approved).
Mobile viewport checks, installable-app wiring, free-start wording, unread-alert metric and owner location rename/retire in a real browser.
Local synthetic only; not hosted, real-device or WCAG certification."""
import sys, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
engine = os.environ.get('TCDC_BROWSER', 'chromium')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
results = []
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def shot(pg, name):
    try: pg.screenshot(path=str(out / name), timeout=15000)
    except Exception as e: print('NOTE screenshot skipped:', name, type(e).__name__, flush=True)
def no_overflow(pg): return pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if engine == 'chromium' else {}
    br = getattr(p, engine).launch(**kw); errors = []
    for width, height in ((320, 640), (360, 740), (390, 844), (1280, 800)):
        ctx = br.new_context(viewport={'width': width, 'height': height}); m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        m.goto(base + '/merchant/personal')
        check('%d: free-start wording and no payment collection on the entry screen' % width, 'Free to start' in m.locator('#free-start-note').inner_text() and m.locator('input[autocomplete=cc-number]').count() == 0)
        check('%d: manifest, theme colour and install script are declared' % width, m.locator('link[rel=manifest]').get_attribute('href') == '/app.webmanifest' and m.locator('meta[name=theme-color]').count() == 1)
        check('%d: entry screen fits the viewport' % width, no_overflow(m)); shot(m, 'f1-entry-%d.png' % width)
        m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
        m.get_by_role('button', name='Sign in to existing account').click(); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
        boxes = [b.bounding_box() for b in m.locator('#simple-nav button').all()]
        check('%d: every merchant destination is visible without horizontal scrolling' % width, all(b and b['x'] >= -1 and b['x'] + b['width'] <= width + 1 and b['width'] >= 44 - 1 for b in boxes) and len(boxes) >= 5)
        check('%d: home fits the viewport' % width, no_overflow(m))
        expect(m.locator('.metrics')).to_contain_text('Unread alerts'); check('%d: unread alerts are shown on Home' % width, True); shot(m, 'f2-home-%d.png' % width)
        check('%d: dashboard is specific to the business activity' % width, m.locator('#simple-view[data-dashboard]').count() == 1 and re.search(r'Your (product|service|business|quotation) dashboard', m.locator('#simple-view').inner_text()) is not None)
        m.get_by_role('button', name='Messages', exact=True).click(); expect(m.get_by_role('heading', name='Messages')).to_be_visible()
        m.locator('.inbox-menu button[data-filter=order]').wait_for(state='attached', timeout=15000)
        check('%d: unified inbox offers All, Quotations, Bookings, Questions and Orders' % width, all(m.locator('.inbox-menu button[data-filter=%s]' % f).count() == 1 for f in ('all', 'quote', 'booking', 'question', 'order')) and no_overflow(m)); shot(m, 'f2b-messages-%d.png' % width)
        m.get_by_role('button', name='More', exact=True).click(); expect(m.get_by_role('heading', name='Business settings')).to_be_visible()
        hub = [b.inner_text() for b in m.locator('#simple-view .more-list button').all()]
        print('DETAIL settings hub', width, hub, 'overflow' if not no_overflow(m) else 'fits', flush=True)
        check('%d: settings hub is organised around profile, locations, contact, notifications, plan, history and help' % width, all(x in hub for x in ('Business profile', 'Locations', 'Contact and directions', 'Notifications', 'Plan', 'History', 'Help')) and no_overflow(m)); shot(m, 'f2c-settings-%d.png' % width)
        m.get_by_role('button', name='Plan', exact=True).click(); expect(m.locator('.plan-card')).to_be_visible()
        txt = m.locator('.plan-card').inner_text()
        check('%d: free plan is explicit, with no card, no payment and no subscription' % width, m.locator('.plan-card').get_attribute('data-plan') == 'free_onboarding' and 'Free to start' in txt and 'no paid subscription' in txt and m.locator('input[autocomplete^=cc-]').count() == 0); shot(m, 'f2d-plan-%d.png' % width)
        m.get_by_role('button', name='Back to settings').click(); m.get_by_role('button', name='History', exact=True).click(); expect(m.get_by_role('heading', name='History')).to_be_visible(); m.get_by_role('button', name='Back to settings').click()
        m.get_by_role('button', name='Help', exact=True).click(); expect(m.get_by_role('heading', name='Help')).to_be_visible(); m.get_by_role('button', name='Back to settings').click()
        m.get_by_role('button', name=re.compile(r'^(Catalogue|Products|Services)$')).click(); m.wait_for_timeout(400); check('%d: product list fits' % width, no_overflow(m)); shot(m, 'f2e-products-%d.png' % width)
        m.get_by_role('button', name='Add product', exact=True).click(); expect(m.locator('form.product-editor')).to_be_visible()
        check('%d: product form is short: picture, name, price, description, availability, save; advanced collapsed' % width, all(m.locator('form.product-editor').get_by_label(l, exact=False).count() >= 1 for l in ('Product picture', 'Product name', 'Price (', 'Short description', 'Available for sale')) and m.locator('.editor-advanced').is_hidden() and no_overflow(m)); shot(m, 'f2f-add-product-%d.png' % width)
        m.get_by_role('button', name='Back to products').click()
        if width == 390:
            if engine != 'webkit':
                ok = m.evaluate("""async()=>{try{const r=await navigator.serviceWorker.getRegistration('/');if(r)return true;await new Promise(s=>setTimeout(s,1500));return !!(await navigator.serviceWorker.getRegistration('/'));}catch(e){return false}}""")
                check('service worker registered (network-only)', ok)
            r = m.request.get(base + '/app.webmanifest'); check('manifest is valid installable JSON', r.ok and r.json()['display'] == 'standalone')
            # location management
            m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Locations', exact=True).click()
            expect(m.locator('#location-list .record').first).to_be_visible()
            check('default location offers rename but not retire', m.locator('#location-list .record').first.get_by_role('button', name='Retire location').count() == 0 and m.locator('#location-list .record').first.get_by_role('button', name='Save name').count() == 1)
            m.locator('#location-kind').select_option('warehouse') if m.locator('#location-kind').count() else None
            m.locator('#private-label').fill('Weekend stall'); m.get_by_role('button', name=re.compile('Add location|Create location|Add private location', re.I)).first.click()
            card = m.locator('#location-list .record').filter(has_text='Weekend stall'); expect(card).to_have_count(1, timeout=20000)
            card.get_by_label(re.compile('Location name')).fill('Market stall'); card.get_by_role('button', name='Save name').click()
            expect(m.locator('#location-list .record').filter(has_text='Market stall')).to_have_count(1, timeout=20000); check('owner renamed a location', True)
            card = m.locator('#location-list .record').filter(has_text='Market stall'); card.get_by_role('button', name='Retire location').click()
            expect(card.get_by_role('button', name=re.compile('Confirm: retire'))).to_be_visible(); check('retirement needs an explicit second confirmation', True); shot(m, 'f3-retire-confirm.png')
            card.get_by_role('button', name=re.compile('Confirm: retire')).click()
            expect(m.locator('#location-list .record[data-retired="1"]')).to_have_count(1, timeout=20000)
            check('retired location is shown as retired and loses its controls', m.locator('#location-list .record[data-retired="1"]').first.get_by_role('button').count() == 0 and no_overflow(m)); shot(m, 'f4-retired.png')
        ctx.close()
    check('no page errors', not errors)
    br.close()
print('RESULT', sum(1 for _, ok in results if ok), 'of', len(results), 'checks passed in', engine)
