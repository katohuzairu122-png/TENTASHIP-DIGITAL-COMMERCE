"""TCDC-UAT-FINAL-R01 items 01-03, 05 and 08: stylesheet integrity, consistent navigation, brand sizing, private-field semantics, Arabic RTL and
accessibility on the real static pages, in Chromium, Firefox and WebKit, desktop and phone. LOCAL synthetic Worker only (scripts/r02/serve.mjs).
Usage: serve.mjs approved seed -> TCDC_BROWSER=chromium python3 scripts/uat_final_browser.py <base> <catalogue> <outdir> [axe.min.js]
Evidence is real browser measurement; it is not a WCAG certification and not a hosted/device test."""
import os, sys, json
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError
base, cat, out = sys.argv[1:4]; axe_path = sys.argv[4] if len(sys.argv) > 4 else 'node_modules/axe-core/axe.min.js'
os.makedirs(out, exist_ok=True); fails = []
def check(n, c, detail=''):
    print(('PASS ' if c else 'FAIL ') + n + ('' if c else ('  -> ' + str(detail))), flush=True)
    if not c: fails.append(n)
ROUTES = [('home', '/discover'), ('explore', '/discover#discover'), ('orders', '/track-order'), ('requests', '/track-request'), ('payments', '/track-finance'), ('account', '/merchant/personal'), ('menu', '/store/' + cat)]
SHELL_ROUTES = {'home', 'explore', 'orders', 'requests', 'payments', 'account'}
METRICS = """() => {
  const de = document.documentElement, body = document.body, n = document.getElementById('customer-nav'), bar = document.querySelector('.tcdc-brandbar');
  const logo = document.querySelector('.tcdc-brand-mark'), r = e => e ? e.getBoundingClientRect() : null, nr = r(n), br = r(bar), lr = r(logo);
  const bg = getComputedStyle(body).backgroundColor;
  const lines = e => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map(x => Math.round(x.top))).size; };
  const cats = [...document.querySelectorAll('.dsc-cat span:last-child')].map(lines);
  return {sheets: [...document.styleSheets].length, bg, overflowX: de.scrollWidth > de.clientWidth + 1, dir: de.dir, lang: de.lang,
    nav: nr && {top: nr.top, bottom: nr.bottom, h: nr.height, pos: getComputedStyle(n).position, display: getComputedStyle(n).display},
    bar: br && {bottom: br.bottom}, logoW: lr && lr.width, logoH: lr && lr.height, brandBadge: !!document.querySelector('.tcdc-brand-environment'),
    catLines: cats, padBottom: parseFloat(getComputedStyle(body).paddingBottom), vh: innerHeight}; }"""
def dark(bg):
    nums = [int(x) for x in bg.replace('rgba(', '').replace('rgb(', '').replace(')', '').split(',')[:3]]
    return sum(nums) < 200 and bg != 'rgba(0, 0, 0, 0)'
with sync_playwright() as pw:
    name = os.getenv('TCDC_BROWSER', 'chromium')
    b = getattr(pw, name).launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if name == 'chromium' and os.getenv('CHROMIUM_PATH') else {}))
    for vp_name, vp in [('desktop', {'width': 1280, 'height': 800}), ('phone', {'width': 390, 'height': 844})]:
        for lang in ['en', 'ar']:
            tag = f'{name}/{vp_name}/{lang}'
            c = b.new_context(viewport=vp, bypass_csp=True); c.add_init_script(f"try{{localStorage.setItem('tcdc.locale','{lang}')}}catch(e){{}}")
            errs = []
            for rn, path in ROUTES:
                p = c.new_page(); p.on('pageerror', lambda e: errs.append(str(e)))
                bad = []; p.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 and not r.url.endswith('/favicon.ico') and '/api/' not in r.url else None)
                p.goto(base + path, wait_until='load'); p.wait_for_timeout(700)
                m = p.evaluate(METRICS)
                check(f'[{tag}] {rn}: stylesheet applied (dark theme, no failed assets)', m['sheets'] >= 1 and dark(m['bg']) and not bad, (m['bg'], m['sheets'], bad))
                check(f'[{tag}] {rn}: no horizontal overflow', not m['overflowX'])
                localized = p.evaluate("()=>!!window.TCDC_I18N")
                if localized: check(f'[{tag}] {rn}: language and direction follow the selection', m['lang'] == lang and m['dir'] == ('rtl' if lang == 'ar' else 'ltr'), (m['lang'], m['dir']))
                else: check(f'[{tag}] {rn}: page without the localisation script stays English left-to-right (known gap, not mirrored)', m['dir'] in ('', 'ltr'), m['dir'])
                if m['logoW'] is not None: check(f'[{tag}] {rn}: brand mark is compact', 24 <= m['logoW'] <= 64 and abs(m['logoW'] - m['logoH']) < 1, (m['logoW'], m['logoH']))
                if rn in SHELL_ROUTES:
                    nav = m['nav']
                    check(f'[{tag}] {rn}: shared navigation present', nav is not None and nav['display'] != 'none')
                    if nav and vp_name == 'desktop':
                        check(f'[{tag}] {rn}: desktop navigation sits directly under the brand bar', m['bar'] is not None and nav['pos'] == 'sticky' and (abs(nav['top'] - m['bar']['bottom']) < 2 or rn == 'explore'), (nav, m['bar']))
                    if nav and vp_name == 'phone':
                        if rn == 'account':
                            # Entry/recovery forms must not sit beneath a fixed navigation bar.
                            main_bottom = p.locator('#main').evaluate("(e)=>e.getBoundingClientRect().bottom")
                            check(f'[{tag}] account: navigation follows the authentication form', nav['pos'] == 'static' and nav['top'] >= main_bottom - 2, (nav, main_bottom))
                            if lang == 'en':
                                p.locator('#new-account').click()
                                nav_after = p.evaluate("()=>({position:getComputedStyle(document.getElementById('customer-nav')).position,navTop:document.getElementById('customer-nav').getBoundingClientRect().top,mainBottom:document.getElementById('main').getBoundingClientRect().bottom})")
                                check(f'[{tag}] registration: navigation follows the create-account form', nav_after['position'] == 'static' and nav_after['navTop'] >= nav_after['mainBottom'] - 2, nav_after)
                                # Frontend contract only: stub Fetch at the page boundary, not engine-specific network interception.
                                # This never creates an account; real API registration is covered by the existing identity suites.
                                p.evaluate("""() => {
                                    const original = window.fetch.bind(window);
                                    window.__tcdcTestRegistrationCalls = 0;
                                    window.fetch = (input, init) => {
                                        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
                                        if (url.origin === location.origin && url.pathname === '/api/v1/auth/register' && init?.method === 'POST') {
                                            window.__tcdcTestRegistrationCalls++;
                                            return Promise.resolve(new Response(JSON.stringify({error:'account_unavailable'}), {
                                                status: 409, headers: {'Content-Type':'application/json'}
                                            }));
                                        }
                                        return original(input, init);
                                    };
                                }""")
                                p.locator('#reg-name').fill('Synthetic Account')
                                p.locator('#reg-email').fill('duplicate@example.com')
                                p.locator('#reg-password').fill('synthetic-password-123')
                                p.locator('#wiz-next').click()
                                # Wait for either the mock or a local validation failure; report a useful diagnostic instead of hiding a regression.
                                try:
                                    p.wait_for_function("window.__tcdcTestRegistrationCalls === 1 && document.getElementById('status').textContent.trim().length > 0", timeout=5000)
                                except PlaywrightTimeoutError:
                                    pass  # The assertions below must still fail and report why.
                                mock_calls = p.evaluate("() => window.__tcdcTestRegistrationCalls")
                                status = p.locator('#status').inner_text()
                                fields = p.locator('#profile-form fieldset[data-step=account] input').evaluate_all("(els)=>els.map(e=>({id:e.id,valid:e.validity.valid,message:e.validationMessage}))")
                                check(f'[{tag}] registration: form reached generic rejection fixture', mock_calls == 1, (mock_calls, fields, status))
                                check(f'[{tag}] registration: generic rejection directs user to sign-in or recovery, not stale refresh', 'Account creation could not be completed.' in status and 'sign in or reset your password' in status and 'stale change' not in status, status)
                                p.locator('#cancel-setup').click()
                        else:
                            check(f'[{tag}] {rn}: phone navigation is the fixed bottom bar and content is not covered', nav['pos'] == 'fixed' and abs(nav['bottom'] - m['vh']) < 2 and m['padBottom'] >= nav['h'] - 2, (nav, m['padBottom']))
                if rn == 'home' and lang == 'en':
                    check(f'[{tag}] home: category labels never break inside a word', m['catLines'] and all(x == 1 for x in m['catLines']), m['catLines'])
                if rn == 'explore':
                    top = p.evaluate("()=>{const h=document.getElementById('discover').getBoundingClientRect(),n=document.getElementById('customer-nav'),nr=n.getBoundingClientRect();return {h:h.top,navBottom:nr.bottom,pos:getComputedStyle(n).position}}")
                    check(f'[{tag}] explore: the anchored section is not hidden under the navigation', top['pos'] == 'fixed' or top['h'] >= top['navBottom'] - 1, top)
                p.screenshot(path=f'{out}/{name}-{vp_name}-{lang}-{rn}.png')
                if lang == 'ar' or vp_name == 'desktop':
                    p.add_script_tag(path=axe_path)
                    res = p.evaluate("async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']},resultTypes:['violations']});return r.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length,sample:v.nodes[0].target.join(' ')}))}")
                    check(f'[{tag}] {rn}: axe-core finds no serious or critical WCAG A/AA violation', not res, res)
                p.close()
            check(f'[{tag}] no uncaught page errors', not errs, errs[:2])
            c.close()
    # item 05: private fields
    for vp_name, vp in [('desktop', {'width': 1280, 'height': 800}), ('phone', {'width': 390, 'height': 844})]:
        c = b.new_context(viewport=vp)
        for rn, path in [('orders', '/track-order'), ('requests', '/track-request')]:
            p = c.new_page(); p.goto(base + path, wait_until='load'); p.wait_for_timeout(400)
            if p.locator('#recover > summary').count() and not p.evaluate("()=>document.getElementById('recover').open"): p.locator('#recover > summary').click()
            ref, sec = p.locator('#reference'), p.locator('#secret')
            check(f'[{name}/{vp_name}] {rn}: no credential semantics, autofill off, no spellcheck', ref.get_attribute('autocomplete') == 'off' and sec.get_attribute('autocomplete') == 'off' and sec.get_attribute('type') == 'password' and sec.get_attribute('spellcheck') == 'false' and ref.get_attribute('name') != 'username')
            check(f'[{name}/{vp_name}] {rn}: constrained to the hex formats', ref.get_attribute('pattern') and sec.get_attribute('pattern') and ref.get_attribute('maxlength') == '32' and sec.get_attribute('maxlength') == '64')
            check(f'[{name}/{vp_name}] {rn}: fields are directly editable (assistive input and automation work)', ref.get_attribute('readonly') is None and sec.get_attribute('readonly') is None)
            ref.fill('A' * 32); sec.fill('B' * 64)
            body_text = p.inner_text('body')
            check(f'[{name}/{vp_name}] {rn}: private key is masked and never printed on the page or in the address', sec.get_attribute('type') == 'password' and ('b' * 64) not in body_text.lower() and ('b' * 64) not in p.url.lower())
            p.close()
        c.close()
    b.close()
print('RESULT', 'FAIL ' + str(len(fails)) if fails else 'PASS', flush=True); sys.exit(1 if fails else 0)
