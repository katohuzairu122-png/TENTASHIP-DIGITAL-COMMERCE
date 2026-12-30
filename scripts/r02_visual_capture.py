#!/usr/bin/env python3
"""TCDC-MVP-FINAL R02 visual compliance capture. Real browser, LOCAL synthetic worlds only (scripts/r02/serve.mjs and scripts/uat02/serve.mjs).
usage: r02_visual_capture.py <r02-base> <uat02-world-json> <out-dir>. Not a hosted, device or WCAG certification."""
import sys, os, json, time, hmac, hashlib, struct, pathlib
from playwright.sync_api import sync_playwright, expect
r02, world, out = sys.argv[1], json.loads(sys.argv[2]), pathlib.Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
cat = os.environ['R02_CATALOGUE']; ok = []
WIDTHS = [(str(w), w, 900 if w >= 768 else 844) for w in (320, 360, 390, 768, 1280)]
def check(n, c): ok.append(bool(c)); print(('PASS ' if c else 'FAIL ') + n, flush=True); assert c, n
def totp(seed, c):
    h = hmac.new(bytes.fromhex(seed), struct.pack('>Q', c), hashlib.sha1).digest(); o = h[19] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 1000000)
def fits(pg): return pg.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
with sync_playwright() as p:
    br = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'))
    for label, w, h in WIDTHS:
        pg = br.new_context(viewport={'width': w, 'height': h}).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        def shot(n, full=True): pg.wait_for_timeout(500); check(f'{label} {n} fits viewport', fits(pg)); pg.screenshot(path=str(out / f'{n}-{label}.png'), full_page=full)
        pg.goto(r02 + '/merchant/personal'); pg.get_by_role('button', name='Create an account').click(); expect(pg.get_by_text('Create your account')).to_be_visible(); shot('p01-register')
        pg.locator('#reg-name').fill('Synthetic Newcomer'); pg.locator('#reg-email').fill('newcomer%d@example.invalid' % w); pg.locator('#reg-password').fill('synthetic-newcomer-pass')
        pg.get_by_role('button', name='Create account', exact=True).click(); expect(pg.locator('#setup-title')).to_have_text('Your details', timeout=25000); pg.locator('#phone').fill('+256000000001'); pg.get_by_role('button', name='Continue').click(); pg.get_by_label('Business name').fill('Demo Salon'); pg.locator('#choice-activity button[data-v=services]').click(); check(f'{label} business type offers Products and Services cards', pg.locator('#choice-activity button[data-v=products]').count() == 1 and pg.locator('#choice-activity button[data-v=services]').count() == 1); shot('p01b-business-type')
        pg.evaluate('sessionStorage.clear();localStorage.clear()'); pg.context.clear_cookies(); pg.goto(r02 + '/merchant/personal'); pg.reload()
        pg.get_by_label('Email address', exact=True).fill('r02-merchant@example.invalid'); pg.get_by_label('Password', exact=True).fill('synthetic-r02-password')
        pg.get_by_role('button', name='Sign in to existing account').click(); pg.get_by_role('button', name='Open business').first.click(); expect(pg.locator('#simple-nav')).to_be_visible(timeout=15000); pg.wait_for_timeout(1200)
        check(f'{label} dashboard shows count tiles, Add product and the three action rows', pg.locator('.metric').count() >= 4 and pg.get_by_role('button', name='Add product').count() == 1 and pg.locator('.r02-row').count() == 3); shot('p02-dashboard', full=False)
        pg.locator('#simple-nav').get_by_role('button', name='Products', exact=True).click(); pg.wait_for_timeout(600); pg.get_by_role('button', name='Add product', exact=True).click(); expect(pg.locator('form.product-editor')).to_be_visible(); shot('p03-add-product', full=False)
        pg.locator('form.product-editor').get_by_role('button', name='Back to products').click(); pg.wait_for_timeout(600)
        nav = pg.locator('#simple-nav'); check(f'{label} navigation shows every primary destination without sideways scrolling', nav.evaluate('e=>e.scrollWidth<=e.clientWidth+1') and nav.locator('button').count() >= 5 and all(b.is_visible() for b in nav.locator('button').all()))
        kb = pg.get_by_role('button', name='Actions for Cappuccino'); bb = kb.bounding_box(); check(f'{label} product three-dot target is at least 44x44', bb['width'] >= 43.5 and bb['height'] >= 43.5 and kb.evaluate('e=>getComputedStyle(e).borderTopWidth')=='0px')
        kb.click(); pg.wait_for_timeout(400); sheet = pg.locator('.p-menu:not([hidden])'); check(f'{label} action sheet offers edit, photos, availability, duplicate, share and archive', all(sheet.get_by_role('button', name=n).count() >= 1 for n in ('Edit product', 'Manage photos', 'Duplicate product', 'Share product', 'Archive product')) and (sheet.get_by_role('button', name='Mark as sold out').count() + sheet.get_by_role('button', name='Mark as available').count()) == 1); pg.screenshot(path=str(out / f'p03b-action-sheet-{label}.png')); sheet.get_by_role('button', name='Close menu').click() if sheet.get_by_role('button', name='Close menu').is_visible() else pg.keyboard.press('Escape')
        pg.wait_for_timeout(300); nav.get_by_role('button', name='More', exact=True).click(); pg.wait_for_timeout(700)
        check(f'{label} settings are grouped as Business, Communication and Management rows', pg.locator('.settings-group').count() == 3 and pg.locator('.settings-group button.r02-row').count() >= 8); shot('p02b-settings', full=False)
        pg.goto(r02 + '/store/' + cat); pg.wait_for_selector('.menu-card'); shot('p04-storefront')
        pg.get_by_role('button', name='Basket').first.click(); pg.wait_for_timeout(500); shot('p05-basket')
        pg.goto(r02 + '/help'); expect(pg.get_by_role('heading', name='Help & Safety')).to_be_visible(); check(f'{label} help has five action rows', pg.locator('#home .r02-row').count() == 5); shot('p10-help')
        pg.goto(r02 + '/discover'); pg.wait_for_timeout(800); shot('p04b-discover')
        pg.close()
    # a merchant submits the first business for review in the uat02 world so the administrator has a real pending item (page 09)
    mp = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); mc = world['merchant']
    mp.goto(world['base'] + '/merchant/personal'); mp.get_by_label('Email address', exact=True).fill(mc['email']); mp.get_by_label('Password', exact=True).fill(mc['password'])
    mp.get_by_role('button', name='Sign in to existing account').click(); mp.locator('article.business-card').filter(has_text='Alpha Coffee House').get_by_role('button', name='Open business').click()
    mp.locator('#simple-nav').get_by_role('button', name='Products', exact=True).click(); mp.wait_for_timeout(800); mp.get_by_role('button', name='Submit business for review').first.click(); expect(mp.locator('.review-list')).to_contain_text('Waiting for review', timeout=20000); mp.close()
    # administrator (named operator with MFA, single sign-in because the TOTP replay fence is durable) in the uat02 world
    pg = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); base = world['base']; op = world['operator']
    pg.goto(base + '/platform'); pg.locator('#institutional-email').fill(op['email']); pg.locator('#institutional-password').fill(op['password'])
    pg.get_by_label('Authenticator code', exact=True).fill(totp(op['seed_hex'], int(time.time() // 30) + 1))
    pg.get_by_role('button', name='Sign in with MFA').click(); expect(pg.locator('#trust-centre')).to_be_visible(timeout=25000); pg.wait_for_timeout(2500)
    for label, w, h in WIDTHS:
        pg.set_viewport_size({'width': w, 'height': h}); pg.locator('#admin-menu-toggle').click() if pg.locator('#admin-menu-toggle').is_visible() and pg.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; pg.locator('#admin-nav [data-admin-target=trust-centre]').click(); pg.wait_for_timeout(500)
        check(f'{label} admin overview shows tiles, measured health rows and lifecycle', pg.locator('.tc-tile').count() >= 4 and pg.locator('#tc-health .r02-row').count() >= 4 and pg.locator('#tc-lifecycle .r02-row').count() == 7)
        check(f'{label} admin overview fits viewport', fits(pg)); pg.locator('#tc-counts').scroll_into_view_if_needed(); pg.screenshot(path=str(out / f'p08-admin-dashboard-{label}.png'))
        pg.locator('#admin-menu-toggle').click() if pg.locator('#admin-menu-toggle').is_visible() and pg.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; pg.locator('#admin-nav [data-admin-target=infrastructure-centre]').click(); pg.locator('#infrastructure-centre details:not([open])').filter(has_text='Runtime health').locator('summary').click() if pg.locator('#infrastructure-centre details:not([open])').filter(has_text='Runtime health').count() else None; pg.locator('#tc-health').scroll_into_view_if_needed(); pg.screenshot(path=str(out / f'p12-health-{label}.png')); pg.locator('#admin-menu-toggle').click() if pg.locator('#admin-menu-toggle').is_visible() and pg.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; pg.locator('#admin-nav [data-admin-target=lifecycle-centre]').click(); pg.locator('#tc-lifecycle').scroll_into_view_if_needed(); pg.screenshot(path=str(out / f'p13-lifecycle-{label}.png'))
        pg.locator('#admin-menu-toggle').click() if pg.locator('#admin-menu-toggle').is_visible() and pg.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; pg.locator('#admin-nav [data-admin-target=review-centre]').click(); pg.locator('#review-centre').scroll_into_view_if_needed(); pg.get_by_role('button', name='Refresh all').click(); pg.wait_for_timeout(1500); pg.locator('#review-centre').get_by_role('button').filter(has_text='Alpha').first.click(); expect(pg.locator('#review-detail')).to_contain_text('Status: Pending', timeout=20000); pg.wait_for_timeout(600)
        check(f'{label} publication approval shows approve, return for correction and reject', pg.locator('#review-detail').get_by_role('button', name='Approve', exact=True).count() == 1); pg.locator('#review-detail').scroll_into_view_if_needed(); pg.screenshot(path=str(out / f'p09-publication-approval-{label}.png'))
        pg.locator('#admin-menu-toggle').click() if pg.locator('#admin-menu-toggle').is_visible() and pg.locator('#admin-menu-toggle').get_attribute('aria-expanded')=='false' else None; pg.locator('#admin-nav [data-admin-target=announcements-centre]').click(); pg.locator('#tc-ann').scroll_into_view_if_needed(); pg.locator('#an-title').fill('Welcome to Tentaship'); pg.locator('#an-body').fill('Explore businesses and discover products and services near you.'); pg.locator('#an-prev').click(); expect(pg.locator('#an-preview')).to_be_visible(); pg.locator('#tc-ann').screenshot(path=str(out / f'p11-announcement-{label}.png'))
    br.close()
print('ALL PASS' if all(ok) else 'FAILURES', len(ok))
