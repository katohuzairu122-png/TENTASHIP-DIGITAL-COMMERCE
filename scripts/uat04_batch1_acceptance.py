#!/usr/bin/env python3
"""TCDC-UAT-04 Batch 1 acceptance (04A session persistence, 04C compact navigation, 04E locations) against the LOCAL synthetic Worker.
Usage: scripts/uat04_batch1_run.sh <evidence-dir> [browsers...]. Local synthetic only; not hosted, real-device or WCAG certification."""
import sys, os, pathlib, re
from playwright.sync_api import sync_playwright, expect
from onboarding_helpers import summon
base, out = sys.argv[1], pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
engine = os.environ.get('TCDC_BROWSER', 'chromium')
EMAIL, PASSWORD = 'r02-merchant@example.invalid', 'synthetic-r02-password'
results = []
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def no_overflow(pg): return pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1')
def sign_in(m):
    m.get_by_label('Email address', exact=True).fill(EMAIL); m.get_by_label('Password', exact=True).fill(PASSWORD)
    m.get_by_role('button', name='Sign in to existing account').click()
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if engine == 'chromium' else {}
    br = getattr(p, engine).launch(**kw); errors = []
    for width, height in ((360, 740), (1280, 800)):
        ctx = br.new_context(viewport={'width': width, 'height': height}); m = ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e))); m.on('dialog', lambda d: d.accept())
        m.goto(base + '/merchant/personal'); sign_in(m); m.get_by_role('button', name='Open business').click(); expect(m.locator('#simple-nav')).to_be_visible()
        # 04A: reload keeps the session and restores the same business and workspace
        m.get_by_role('button', name='More', exact=True).click(); expect(m.get_by_role('heading', name='Business settings')).to_be_visible()
        m.reload(); expect(m.locator('#simple-nav')).to_be_visible(timeout=20000)
        check('%d: reload keeps the merchant signed in (no sign-in form)' % width, m.locator('#access').is_hidden())
        check('%d: reload restores the same business and the More section' % width, m.locator('#simple-nav button[aria-current=page]').inner_text() == 'More')
        check('%d: no credential or token is kept in browser storage' % width, m.evaluate("""()=>{const all=JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]);return !/synthetic|[A-Za-z0-9_-]{43}|password|token/i.test(all);}"""))
        check('%d: session cookie is not readable by scripts (HttpOnly)' % width, 'tcdc_session' not in m.evaluate('document.cookie'))
        m2 = ctx.new_page(); m2.goto(base + '/merchant/personal'); expect(m2.locator('#simple-nav')).to_be_visible(timeout=20000)
        check('%d: a new tab of the same browser resumes the session' % width, m2.locator('#access').is_hidden()); m2.close()
        # 04C: navigation is compact, in normal flow and never overlays content
        nav = m.locator('#simple-nav'); pos = nav.evaluate('e=>getComputedStyle(e).position')
        # MVP-FINAL R02 supersedes the 04C 'not sticky' rule: the phone navigation is a compact fixed bottom bar and the workspace reserves room so it never covers content.
        if width < 768: check('%d: mobile navigation is a compact fixed bottom bar that reserves space' % width, pos == 'fixed' and nav.evaluate('e=>getComputedStyle(e).bottom') == '0px' and m.evaluate("()=>parseFloat(getComputedStyle(document.querySelector('#simple-workspace')).paddingBottom)") >= 60)
        nb = nav.bounding_box(); check('%d: navigation height is compact' % width, nb['height'] <= (110 if width < 768 else 600))
        m.get_by_role('button', name='Home', exact=True).click(); m.wait_for_timeout(300)
        y0 = m.locator('#simple-nav').evaluate('e=>e.getBoundingClientRect().top'); m.evaluate('window.scrollTo(0,400)'); m.wait_for_timeout(200)
        y1 = m.locator('#simple-nav').evaluate('e=>e.getBoundingClientRect().top')
        check('%d: phone navigation stays pinned to the bottom edge while scrolling (R02)' % width, width >= 768 or abs(y1 - y0) < 2)
        check('%d: page fits the viewport' % width, no_overflow(m))
        # 04E: locations
        m.evaluate('window.scrollTo(0,0)')
        m.get_by_role('button', name='More', exact=True).click(); m.get_by_role('button', name='Locations', exact=True).click()
        expect(m.locator('#location-list .record').first).to_be_visible()
        body = m.locator('#locations').inner_text(); print('BODY:', body[:600].replace(chr(10),' | '))
        check('%d: locations screen uses plain business wording' % width, not re.search(r'private inventory|IANA|batch|operational', body, re.I))
        check('%d: name field is not auto-filled with the account email' % width, m.locator('#private-label').input_value() == '' and m.locator('#private-label').get_attribute('autocomplete') == 'off')
        m.locator('#location-country').select_option('KE'); check('%d: choosing a country selects its time zone' % width, m.locator('#location-timezone').input_value() == 'Africa/Nairobi')
        m.locator('#location-country').select_option('UG')
        m.locator('#private-label').fill('Back store'); m.get_by_role('button', name='Add location').click()
        expect(m.locator('#location-list .record').filter(has_text='Back store')).to_have_count(1, timeout=20000)
        check('%d: a location can be added with country and time zone pickers' % width, True)
        check('%d: locations screen fits the viewport' % width, no_overflow(m))
        m.screenshot(path=str(out / ('locations-%d.png' % width)))
        # sign out ends the session: reload must NOT resume
        summon(m, 'Sign out'); expect(m.locator('#access')).to_be_visible(timeout=20000)
        m.reload(); m.wait_for_timeout(1500)
        check('%d: after sign-out a reload shows sign-in again' % width, m.locator('#access').is_visible())
        ctx.close()
    check('no page errors', not errors)
    br.close()
print('RESULT', sum(1 for _, ok in results if ok), 'of', len(results), 'checks passed in', engine)
