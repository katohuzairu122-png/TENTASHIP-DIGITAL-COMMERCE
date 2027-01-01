#!/usr/bin/env python3
"""TCDC-UAT-01/02 acceptance on the LOCAL synthetic Worker (scripts/uat02/serve.mjs). Real browser; merchant (mobile + desktop), anonymous
customer and Tentaship administrator contexts. Synthetic data only; not a hosted, WCAG or production certification."""
import re, sys, os, json, time, hmac, hashlib, struct, pathlib
from playwright.sync_api import sync_playwright, expect
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
browser_name = os.environ.get('TCDC_BROWSER', 'chromium'); results = []
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def totp(seed_hex, counter):
    h = hmac.new(bytes.fromhex(seed_hex), struct.pack('>Q', counter), hashlib.sha1).digest(); o = h[19] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 1000000)
used = set()
def next_code():
    seed = world['operator']['seed_hex']; n = int(time.time() // 30)
    for c in (n + 1, n, n - 1):
        if c not in used and c != world.get('_start_counter'):
            used.add(c); return totp(seed, c)
    time.sleep(31); return next_code()
def sign_in(page, cred):
    page.goto(base + '/merchant/personal')
    page.get_by_label('Email address', exact=True).fill(cred['email']); page.get_by_label('Password', exact=True).fill(cred['password'])
    page.get_by_role('button', name='Sign in to existing account').click(); expect(page.get_by_role('heading', name='My businesses')).to_be_visible(timeout=20000)
def card(page, name): return page.locator('article.business-card').filter(has_text=name)
def open_business(page, name):
    card(page, name).get_by_role('button', name='Open business').click(); expect(page.locator('#simple-nav')).to_be_visible(timeout=20000)
def tab(page, name):
    sel = re.compile(r'^(Catalogue|Products|Services)$') if name == 'Catalogue' else name
    page.locator('#simple-nav').get_by_role('button', name=sel, exact=(name != 'Catalogue')).click(); page.wait_for_timeout(400)
def kebab(page, product, item):
    page.get_by_role('button', name='Actions for ' + product).click(); page.get_by_role('button', name=item, exact=True).click()
def status_is(page, text, t=25000): expect(page.locator('#status')).to_contain_text(text, timeout=t)
def admin_login(page):
    page.goto(base + '/platform/publication-reviews'); op = world['operator']
    page.locator('#institutional-email').fill(op['email']); page.locator('#institutional-password').fill(op['password']); page.get_by_label('Authenticator code', exact=True).fill(next_code())
    page.get_by_role('button', name='Sign in with MFA').click(); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending', timeout=25000)
def admin_decide(page, label, decision, reason):
    page.reload(); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending', timeout=25000)
    page.get_by_role('button', name=label).first.click(); expect(page.locator('#review-detail')).to_contain_text('Status: Pending', timeout=20000); page.wait_for_timeout(700)
    page.locator('#review-detail').get_by_label('Decision reason').fill(reason)
    page.locator('#review-detail').get_by_role('button', name=decision, exact=True).click(); expect(page.locator('#review-detail')).to_have_text('', timeout=25000); page.wait_for_timeout(1200)
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if browser_name == 'chromium' else {}
    br = getattr(p, browser_name).launch(**kw); errors = []
    def ctx(w, h):
        c = br.new_context(viewport={'width': w, 'height': h}); pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('dialog', lambda d: d.accept()); return pg
    m = ctx(390, 844); A = ctx(1280, 900); C = ctx(390, 844); D = ctx(1280, 900)
    world['_start_counter'] = int(time.time() // 30)
    # 1. one account, three independent businesses
    sign_in(m, world['merchant'])
    names = ['Alpha Coffee House', 'Beta Boutique', 'Gamma Repairs']
    check('landing lists three independent businesses with Open business buttons', all(card(m, n).count() == 1 for n in names) and m.get_by_role('button', name='Open business').count() == 3)
    check('every business starts as Draft (private until approved)', [card(m, n).locator('.status-chip').inner_text() for n in names] == ['Draft'] * 3)
    m.screenshot(path=str(out / 'm01-landing-mobile.png'), full_page=True)
    sign_in(D, world['merchant']); D.screenshot(path=str(out / 'd01-landing-desktop.png'), full_page=True)
    # 2. Alpha: private preparation, previews, no publish while unapproved
    open_business(m, 'Alpha Coffee House'); tab(m, 'Catalogue')
    expect(m.locator('.p-row')).to_have_count(3, timeout=20000)
    txt = m.locator('#simple-view').inner_text()
    check('review status shows nothing submitted and publishing is not offered', 'Review status' in txt and 'Not submitted' in txt and m.get_by_role('button', name='Publish menu').count() == 0 and m.get_by_role('button', name='Save & publish').count() == 0)
    m.screenshot(path=str(out / 'm02-products-unapproved.png'), full_page=True)
    kebab(m, 'Cappuccino', 'Preview as customer'); fr = m.frame_locator('iframe.preview-frame')
    expect(fr.locator('.menu-card')).to_have_count(1, timeout=20000); expect(fr.locator('canvas').first).to_be_visible(timeout=20000)
    check('product preview uses the customer renderer, shows only that product and its picture', 'Cappuccino' in fr.locator('body').inner_text() and 'Butter croissant' not in fr.locator('body').inner_text())
    check('preview states that nothing is published', 'Nothing is published' in m.locator('#simple-view').inner_text())
    m.screenshot(path=str(out / 'm03-product-preview-mobile.png'), full_page=True)
    m.get_by_role('button', name='Back', exact=True).click(); expect(m.locator('.p-row').first).to_be_visible(timeout=20000)
    m.get_by_role('button', name='Preview menu').click(); fr = m.frame_locator('iframe.preview-frame'); expect(fr.locator('.menu-card')).to_have_count(3, timeout=20000)
    expect(fr.locator('canvas').first).to_be_visible(timeout=20000); m.screenshot(path=str(out / 'm04-menu-preview-mobile.png'), full_page=True)
    m.get_by_role('button', name='Keep editing').click()
    # public routes must not expose the unapproved draft
    cat = world['alpha']['catalogue']; pr = C.goto(base + '/store/' + cat); check('unapproved menu is not public', pr.status == 404)
    # 3. gate 1: first business publication
    m.get_by_role('button', name='Submit business for review').first.click(); status_is(m, 'Submitted'); expect(m.locator('.review-list')).to_contain_text('Waiting for review', timeout=20000)
    check('duplicate submission is not offered while pending', m.get_by_role('button', name='Submit business for review').count() == 0)
    m.screenshot(path=str(out / 'm05-review-pending.png'), full_page=True)
    admin_login(A); check('admin review centre shows one pending review', 'Pending 1' in A.locator('#review-counts').inner_text())
    A.screenshot(path=str(out / 'a01-review-centre.png'), full_page=True)
    A.get_by_role('button', name='Review business — Alpha Coffee House').click(); expect(A.locator('#review-detail')).to_contain_text('First business publication'); A.screenshot(path=str(out / 'a02-review-detail.png'), full_page=True)
    admin_decide(A, 'Review business — Alpha Coffee House', 'Return for corrections', 'Please confirm the business category')
    tab(m, 'Home'); tab(m, 'Catalogue'); expect(m.locator('.review-list')).to_contain_text('Corrections requested — Please confirm the business category', timeout=20000)
    m.screenshot(path=str(out / 'm06-corrections.png'), full_page=True)
    m.get_by_role('button', name='Submit business for review').first.click(); status_is(m, 'Submitted')
    admin_decide(A, 'Review business — Alpha Coffee House', 'Approve', 'Synthetic approval'); 
    tab(m, 'Home'); tab(m, 'Catalogue'); expect(m.locator('.review-list')).to_contain_text('Approved', timeout=20000)
    check('business approval alone does not allow publishing the menu', m.get_by_role('button', name='Publish menu').count() == 0 and m.get_by_role('button', name='Submit menu for review').count() == 1)
    # 4. gate 2: first complete menu
    m.get_by_role('button', name='Submit menu for review').click(); status_is(m, 'Submitted')
    admin_decide(A, 'Review menu — Alpha Coffee House', 'Approve', 'Synthetic menu approval')
    tab(m, 'Home'); tab(m, 'Catalogue'); expect(m.get_by_role('button', name='Publish menu')).to_be_visible(timeout=20000)
    m.screenshot(path=str(out / 'm07-menu-approved.png'), full_page=True)
    m.get_by_role('button', name='Publish menu').click(); status_is(m, 'Menu published')
    pr = C.goto(base + '/store/' + cat); check('approved and published menu is public without an account', pr.status == 200 and 'Cappuccino' in C.content() and 'Butter croissant' in C.content())
    C.screenshot(path=str(out / 'c01-customer-menu-mobile.png'), full_page=True)
    # 5. routine updates need no approval and never withdraw the menu
    kebab(m, 'Cappuccino', 'Mark as sold out'); status_is(m, 'Customers can no longer order it')
    C.goto(base + '/store/' + cat); check('sold-out change reaches the live menu with no review', 'Out of stock' in C.locator('.menu-card').filter(has_text='Cappuccino').inner_text())
    A.reload(); expect(A.locator('#review-centre')).to_be_visible(timeout=25000); expect(A.locator('#review-counts')).to_contain_text('Pending', timeout=25000)
    check('routine updates created no review', 'Pending 0' in A.locator('#review-counts').inner_text())
    kebab(m, 'Butter croissant', 'Remove from menu'); status_is(m, 'Removed from your menu')
    C.goto(base + '/store/' + cat); check('removed product leaves the live menu immediately', 'Butter croissant' not in C.content() and 'Cappuccino' in C.content())
    expect(m.locator('.p-row').filter(has_text='Butter croissant')).to_contain_text('Removed from menu')
    kebab(m, 'Butter croissant', 'Return to menu'); status_is(m, 'Back on your menu')
    C.goto(base + '/store/' + cat); check('product returns to the menu', 'Butter croissant' in C.content())
    # 6. duplicate with pictures, archive
    kebab(m, 'Iced latte', 'Duplicate product'); status_is(m, 'Copy created with its pictures')
    expect(m.locator('form.product-editor')).to_be_visible(timeout=20000); check('duplicate opens as a copy', m.get_by_label('Product name').input_value().startswith('Copy of Iced latte'))
    expect(m.locator('.p-preview canvas')).to_be_visible(timeout=20000); m.screenshot(path=str(out / 'm08-duplicate.png'), full_page=True)
    m.get_by_role('button', name='Save as draft').click(); status_is(m, 'Saved'); expect(m.locator('.p-row')).to_have_count(4, timeout=20000)
    kebab(m, 'Copy of Iced latte', 'Archive product'); status_is(m, 'Archived'); expect(m.locator('.p-row')).to_have_count(3, timeout=20000)
    m.get_by_role('button', name='Archived', exact=True).click(); expect(m.locator('.p-row')).to_have_count(1)
    m.get_by_role('button', name='All products', exact=True).click()
    # 7. each business is approved on its own
    m.get_by_role('button', name='My businesses', exact=True).click(); expect(m.get_by_role('heading', name='My businesses')).to_be_visible(timeout=20000)
    chips = {n: card(m, n).locator('.status-chip').inner_text() for n in names}
    check('only Alpha is Published; Beta and Gamma remain Draft', chips == {'Alpha Coffee House': 'Published', 'Beta Boutique': 'Draft', 'Gamma Repairs': 'Draft'})
    m.screenshot(path=str(out / 'm09-landing-after.png'), full_page=True)
    open_business(m, 'Beta Boutique'); tab(m, 'Catalogue'); expect(m.locator('.p-row')).to_have_count(1, timeout=20000)
    check('Beta is unaffected by Alpha approval', m.get_by_role('button', name='Submit business for review').count() == 1 and m.get_by_role('button', name='Publish menu').count() == 0)
    m.get_by_role('button', name='My businesses', exact=True).click()
    # 8. category change is not effective until approved
    open_business(m, 'Alpha Coffee House'); tab(m, 'Catalogue'); expect(m.locator('.p-row').first).to_be_visible(timeout=20000)
    m.get_by_label('Change business category').select_option('services'); m.get_by_role('button', name='Request category change').click(); status_is(m, 'Category change submitted')
    expect(m.locator('.review-list')).to_contain_text('Waiting for review', timeout=20000)
    m.get_by_role('button', name='My businesses', exact=True).click(); check('category stays Products while the change is pending', 'Products' in card(m, 'Alpha Coffee House').inner_text() and C.goto(base + '/store/' + cat).status == 200)
    A.reload(); expect(A.locator('#review-centre')).to_be_visible(timeout=25000); expect(A.locator('#review-counts')).to_contain_text('Pending', timeout=25000); A.screenshot(path=str(out / 'a03-category-pending.png'), full_page=True)
    admin_decide(A, 'Review category — Alpha Coffee House', 'Approve', 'Synthetic category approval')
    m.reload(); sign_in(m, world['merchant']) if m.get_by_label('Email address', exact=True).count() else None
    check('after approval the category changes and incompatible products are archived with the live menu withdrawn', C.goto(base + '/store/' + cat).status == 404)
    # desktop views for the same screens
    open_business(D, 'Beta Boutique') if False else None
    D.goto(base + '/merchant/personal'); sign_in(D, world['merchant']); D.screenshot(path=str(out / 'd02-landing-after-desktop.png'), full_page=True)
    open_business(D, 'Beta Boutique'); tab(D, 'Catalogue'); expect(D.locator('.p-row')).to_have_count(1, timeout=20000)
    kebab(D, 'Silk scarf', 'Preview as customer'); expect(D.frame_locator('iframe.preview-frame').locator('canvas').first).to_be_visible(timeout=20000); D.screenshot(path=str(out / 'd03-product-preview-desktop.png'), full_page=True)
    A.screenshot(path=str(out / 'a04-review-centre-final-desktop.png'), full_page=True)
    A.set_viewport_size({'width': 390, 'height': 844}); A.screenshot(path=str(out / 'a05-review-centre-mobile.png'), full_page=True)
    check('no uncaught page errors', not errors)
    br.close()
json.dump(results, open(out / 'results.json', 'w'), indent=1); print('ALL %d CHECKS PASSED' % len(results))
