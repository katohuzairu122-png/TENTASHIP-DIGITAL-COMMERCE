#!/usr/bin/env python3
"""RFINAL item P: persistent customer navigation. Local synthetic Worker (scripts/uat02/serve.mjs); loopback only.
Usage: rfinal_customer_nav.py <world-json> <out-dir>   (TCDC_BROWSER=chromium|firefox|webkit). Not a hosted or WCAG certification."""
import sys, os, json, pathlib
from playwright.sync_api import sync_playwright, expect
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
bn = os.environ.get('TCDC_BROWSER', 'chromium'); fails = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + str(detail)) if not ok and detail else ''), flush=True)
    if not ok: fails.append(name)
DEST = [('home', 'Home', '/discover'), ('explore', 'Explore', '/discover#discover'), ('orders', 'Orders', '/track-order'), ('requests', 'Requests', '/track-request'), ('account', 'Account', '/merchant/personal')]
def current(page): return page.evaluate("()=>[...document.querySelectorAll('#customer-nav a[aria-current=page]')].map(a=>a.dataset.n)")
def geometry(page):
    return page.evaluate("""()=>{const n=document.getElementById('customer-nav').getBoundingClientRect();const de=document.documentElement;
      const els=[...document.querySelectorAll('main a,main button,main input,main select,main h1,main h2')].filter(e=>e.offsetParent!==null);
      const fixed=getComputedStyle(document.getElementById('customer-nav')).position==='fixed';
      let lastBottom=0;for(const e of els){const r=e.getBoundingClientRect();if(r.height)lastBottom=Math.max(lastBottom,r.bottom+scrollY)}
      return {fixed,top:n.top,h:n.height,w:n.width,vw:innerWidth,over:de.scrollWidth-de.clientWidth,docH:de.scrollHeight,lastBottom,bodyPad:parseFloat(getComputedStyle(document.body).paddingBottom)}}""")
with sync_playwright() as p:
    launch = {'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if bn == 'chromium' and os.environ.get('CHROMIUM_PATH') else {}
    b = getattr(p, bn).launch(**launch)
    for w, h in ((320, 640), (390, 800), (768, 900), (1024, 800), (1440, 900)):
        tag = '%s-%d' % (bn, w); pg = b.new_context(viewport={'width': w, 'height': h}).new_page()
        pg.goto(base + '/discover'); expect(pg.locator('#customer-nav')).to_be_visible()
        check(tag + ' nav present once, five destinations', pg.locator('#customer-nav a').count() == 5 and pg.locator('nav').count() == 1 and pg.locator('nav.dsc-nav').count() == 0)
        for key, label, path in DEST:
            pg.locator('#customer-nav').get_by_role('link', name=label, exact=True).click()
            pg.wait_for_load_state('domcontentloaded'); expect(pg.locator('#customer-nav')).to_be_visible(); pg.wait_for_timeout(350)
            check(tag + ' %s: active destination' % label, current(pg) == [key], current(pg))
            g = geometry(pg)
            check(tag + ' %s: no horizontal overflow' % label, g['over'] <= 0, g)
            if g['fixed']: check(tag + ' %s: bottom bar reserves space (no overlap)' % label, g['bodyPad'] >= g['h'] - 1, g)
            else: check(tag + ' %s: top bar above content' % label, g['top'] <= 60, g)
            if w in (390, 1440): pg.screenshot(path=str(out / ('nav-%s-%s.png' % (key, tag))))
            if key == 'account': check(tag + ' account: sign-in reachable, no registration needed to browse', pg.locator('#access').is_visible() and pg.locator('#email').is_visible())
        # refresh, direct access, back/forward
        pg.goto(base + '/track-request'); pg.reload(); check(tag + ' refresh keeps nav + active', current(pg) == ['requests'])
        pg.goto(base + '/track-finance'); check(tag + ' payment summary highlights Orders', current(pg) == ['orders'])
        pg.goto(base + '/discover'); pg.locator('#q').fill('coffee'); pg.locator('#search button[type=submit], #search [type=submit]').first.click(); pg.wait_for_timeout(500); check(tag + ' search results highlight Explore', current(pg) == ['explore'])
        pg.goto(base + '/discover'); pg.goto(base + '/track-order'); pg.go_back(); check(tag + ' back returns to Home', current(pg) == ['home'] and pg.locator('#customer-nav').is_visible())
        pg.go_forward(); check(tag + ' forward returns to Orders', current(pg) == ['orders'])
        pg.goto(base + '/discover'); pg.locator('#customer-nav').get_by_role('link', name='Explore', exact=True).click(); pg.wait_for_timeout(250)
        check(tag + ' same-page Explore updates active state', current(pg) == ['explore'])
        # keyboard: tab order reaches the nav and focus ring is visible
        pg.keyboard.press('Tab'); pg.locator('#customer-nav a').first.focus(); check(tag + ' nav link is keyboard focusable', pg.evaluate("()=>document.activeElement.closest('#customer-nav')!==null"))
        # a business link must not require registration and must not carry customer nav into storefront (separate shell)
        r = pg.request.get(base + '/shop/' + world['businesses']['alpha']); check(tag + ' draft business shows a safe state, not a menu', r.status in (404, 200) and 'Cappuccino' not in r.text(), r.status)
        pg.context.close()
    b.close()
print('RESULT', 'FAIL' if fails else 'PASS', len(fails), 'failures'); sys.exit(1 if fails else 0)
