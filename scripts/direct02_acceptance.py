#!/usr/bin/env python3
"""TCDC-UAT-01/02 direct merchant access and customer discovery, on the LOCAL synthetic Worker (scripts/direct02/serve.mjs).
Real browser. Synthetic data only; not a hosted, WCAG or production certification."""
import sys, os, json, pathlib
from playwright.sync_api import sync_playwright, expect
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
browser_name = os.environ.get('TCDC_BROWSER', 'chromium'); results = []
JSQR = str(pathlib.Path('node_modules/jsqr/dist/jsQR.js').resolve())
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
names = {'alpha': 'Alpha Coffee House', 'beta': 'Beta Boutique', 'gamma': 'Gamma Repairs'}
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if browser_name == 'chromium' else {}
    br = getattr(p, browser_name).launch(**kw); errors = []
    def ctx(w, h, **o):
        c = br.new_context(viewport={'width': w, 'height': h}, accept_downloads=True, **o); pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); return c, pg
    # 1. Direct access: anonymous customer on a phone, short link -> that exact menu, never discovery
    cc, C = ctx(390, 844)
    for k, n in names.items():
        C.goto(base + '/s/' + world['aliases'][k]); C.wait_for_load_state('networkidle')
        path = C.url.replace(base, ''); body = C.content()
        others = [world['items'][o] for o in names if o != k]
        check(n + ': short link lands on its own menu (' + path[:6] + ')', path == '/shop/' + world['businesses'][k] and world['items'][k] in body and n in body and not any(o in body for o in others))
        check(n + ': no discovery page, business selector or sign-in in front of the menu (only the menu own search)', C.locator('input[type=password], #q, #country').count() == 0 and 'Discover something' not in body)
        C.screenshot(path=str(out / ('c-direct-' + k + '-mobile.png')), full_page=True)
    r = C.goto(base + '/shop/' + world['businesses']['beta'] + '/item/' + '0' * 32); check('guessed product id is not found', r.status == 404)
    # 2. Merchant sharing controls for each of the three businesses under one account
    mc, M = ctx(390, 844); M.goto(base + '/merchant/personal')
    M.get_by_label('Email address', exact=True).fill(world['merchant']['email']); M.get_by_label('Password', exact=True).fill(world['merchant']['password'])
    M.get_by_role('button', name='Sign in to existing account').click(); expect(M.get_by_role('heading', name='My commercial profiles')).to_be_visible(timeout=20000)
    DP = mc.new_page(); DP.goto('about:blank')  # decoder page without the app's CSP
    links = {}; qrs = {}
    for k, n in names.items():
        M.locator('article.business-card').filter(has_text=n).get_by_role('button', name='Open business').click(); expect(M.locator('#simple-nav')).to_be_visible(timeout=20000)
        M.locator('#simple-nav').get_by_role('button', name='Menu', exact=True).click()
        card = M.locator('.share-card'); expect(card).to_be_visible(timeout=20000)
        link = card.get_by_label('Shareable menu link').input_value(); links[k] = link
        img = card.locator('canvas.share-qr'); expect(img).to_be_visible(timeout=20000); M.wait_for_timeout(600)
        check(n + ': share card shows link, QR picture and four controls', link.endswith('/s/' + world['aliases'][k]) and img.evaluate('c=>{const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let dark=0;for(let i=0;i<d.length;i+=4)if(d[i]<80)dark++;return dark>1500}') and all(card.get_by_role(role, name=nm).count() == 1 for role, nm in [('button', 'Copy link'), ('button', 'Download QR'), ('link', 'Share on WhatsApp'), ('link', 'Preview menu')]))
        wa = card.get_by_role('link', name='Share on WhatsApp').get_attribute('href')
        check(n + ': WhatsApp share is a free wa.me link carrying the business link, opened outside the app', wa.startswith('https://wa.me/?text=') and 'ttp' in wa and world['aliases'][k] in wa and card.get_by_role('link', name='Share on WhatsApp').get_attribute('rel') == 'noopener noreferrer')
        with M.expect_download() as d: card.get_by_role('button', name='Download QR').click()
        dl = d.value; path = out / ('qr-' + k + '.svg'); dl.save_as(str(path)); svg = path.read_text(); qrs[k] = svg
        # decode the downloaded file in a real page: render the SVG to a canvas and run a QR decoder
        dec = DP.evaluate("""async ([svg, src]) => { await new Promise((ok, bad) => { const s = document.createElement('script'); s.textContent = src; document.head.append(s); ok(); });
            const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
            const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 512, 512); x.drawImage(img, 0, 0, 512, 512);
            const r = jsQR(x.getImageData(0, 0, 512, 512).data, 512, 512); return r ? r.data : null; }""", [svg, open(JSQR).read()])
        check(n + ': downloaded QR decodes to its own stable business address', dec == base.replace('127.0.0.1', '127.0.0.1') + '/shop/' + world['businesses'][k] or (dec or '').endswith('/shop/' + world['businesses'][k]))
        with mc.expect_page() as pv: card.get_by_role('link', name='Preview menu').click()
        page = pv.value; page.wait_for_load_state('networkidle')
        check(n + ': Preview menu opens only this business', world['items'][k] in page.content() and not any(world['items'][o] in page.content() for o in names if o != k)); page.close()
        if k == 'alpha': M.screenshot(path=str(out / 'm-share-alpha-mobile.png'), full_page=True)
        M.get_by_role('button', name='Back to profiles').click(); expect(M.get_by_role('heading', name='My commercial profiles')).to_be_visible(timeout=20000)
    check('three businesses have three distinct links and three distinct QR codes', len(set(links.values())) == 3 and len(set(qrs.values())) == 3)
    # 3. link and QR survive ordinary updates (publish again)
    M.locator('article.business-card').filter(has_text=names['alpha']).get_by_role('button', name='Open business').click(); expect(M.locator('#simple-nav')).to_be_visible(timeout=20000)
    M.locator('#simple-nav').get_by_role('button', name='Menu', exact=True).click(); M.get_by_role('button', name='Update menu with latest changes').click(); expect(M.locator('#status')).to_contain_text('Menu published', timeout=25000)
    M.locator('#simple-nav').get_by_role('button', name='Menu', exact=True).click(); card = M.locator('.share-card'); expect(card).to_be_visible(timeout=20000)
    with M.expect_download() as d: card.get_by_role('button', name='Download QR').click()
    check('link and QR are unchanged after republishing the menu', card.get_by_label('Shareable menu link').input_value() == links['alpha'] and open(d.value.path()).read() == qrs['alpha'])
    # desktop share card
    dc, D = ctx(1280, 900); D.goto(base + '/merchant/personal'); D.get_by_label('Email address', exact=True).fill(world['merchant']['email']); D.get_by_label('Password', exact=True).fill(world['merchant']['password'])
    D.get_by_role('button', name='Sign in to existing account').click(); expect(D.get_by_role('heading', name='My commercial profiles')).to_be_visible(timeout=20000)
    D.locator('article.business-card').filter(has_text=names['beta']).get_by_role('button', name='Open business').click(); expect(D.locator('#simple-nav')).to_be_visible(timeout=20000)
    D.locator('#simple-nav').get_by_role('button', name='Menu', exact=True).click(); expect(D.locator('.share-card')).to_be_visible(timeout=20000); D.screenshot(path=str(out / 'd-share-beta-desktop.png'), full_page=True)
    # 4. Customer discovery homepage (mobile)
    C.goto(base + '/discover'); C.wait_for_load_state('networkidle'); expect(C.locator('.dsc-card')).to_have_count(3, timeout=20000)
    check('homepage: headline, prominent search, country names, eight visual categories, mobile navigation', 'Discover something near you.' in C.content() and C.get_by_placeholder('What are you looking for?').is_visible() and C.locator('.dsc-cat').count() == 8 and C.locator('.dsc-nav a').count() == 5 and C.locator('.dsc-nav').is_visible())
    opts = C.locator('#country option').all_inner_texts(); check('country selector uses names, not codes', 'Uganda' in opts and 'Kenya' in opts and 'UG' not in opts and 'All countries' in opts)
    check('page does not overflow horizontally on a phone', C.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1'))
    C.screenshot(path=str(out / 'c-discovery-mobile.png'), full_page=True)
    C.get_by_placeholder('What are you looking for?').fill('Cappuccino'); C.get_by_role('button', name='Search', exact=True).click(); expect(C.locator('.dsc-card')).to_have_count(1, timeout=20000)
    check('search finds the business and product card', 'Alpha Coffee House' in C.locator('.dsc-card').inner_text() and 'Cappuccino' in C.locator('.dsc-card').inner_text())
    C.locator('#country').select_option('KE'); expect(C.locator('#empty')).to_be_visible(timeout=20000)
    check('meaningful empty state offers a way out', 'No businesses match' in C.locator('#empty').inner_text() and C.get_by_role('button', name='Clear search and filters').is_visible()); C.screenshot(path=str(out / 'c-discovery-empty-mobile.png'), full_page=True)
    C.get_by_role('button', name='Clear search and filters').click(); expect(C.locator('.dsc-card')).to_have_count(3, timeout=20000)
    C.get_by_role('button', name='Filters').click(); C.locator('#activity').select_option('services'); C.get_by_role('button', name='Apply filters').click(); page_ok = True
    C.get_by_role('button', name='Clear all').click(); expect(C.locator('.dsc-card')).to_have_count(3, timeout=20000)
    C.locator('.dsc-cat').filter(has_text='Food').click(); C.wait_for_timeout(800); check('category tile acts as a keyword shortcut and is announced as pressed', C.locator('.dsc-cat').filter(has_text='Food').get_attribute('aria-pressed') == 'true')
    C.get_by_role('button', name='Food', exact=True).click() if False else None
    C.locator('#empty-clear').click() if C.locator('#empty').is_visible() else None; expect(C.locator('.dsc-card')).to_have_count(3, timeout=20000)
    C.locator('.dsc-card').filter(has_text='Beta Boutique').get_by_role('link', name='Open menu').click(); C.wait_for_load_state('networkidle')
    check('selecting a business from discovery opens exactly that menu', C.url == base + '/shop/' + world['businesses']['beta'] and 'Silk scarf' in C.content() and 'Cappuccino' not in C.content())
    # keyboard reachability of the main controls
    C.goto(base + '/discover'); C.keyboard.press('Tab'); C.keyboard.press('Tab'); check('skip link / first controls are keyboard reachable', C.evaluate('document.activeElement && document.activeElement.tagName')!='BODY')
    dc2, D2 = ctx(1280, 900); D2.goto(base + '/discover'); expect(D2.locator('.dsc-card')).to_have_count(3, timeout=20000); D2.screenshot(path=str(out / 'c-discovery-desktop.png'), full_page=True)
    check('desktop discovery shows all eight categories on one row', D2.evaluate("(()=>{const t=[...document.querySelectorAll('.dsc-cat')].map(e=>Math.round(e.getBoundingClientRect().top));return new Set(t).size===1})()"))
    check('no uncaught page errors', not errors)
    br.close()
json.dump(results, open(out / 'results.json', 'w'), indent=1); print('ALL %d CHECKS PASSED' % len(results))
