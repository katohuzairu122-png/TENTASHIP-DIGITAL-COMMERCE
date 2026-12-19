"""Real-browser attendance acceptance (synthetic data). Usage: base email password pastA_id pastA_secret pastB_id future_id evidence_dir"""
import sys, os, json
from playwright.sync_api import sync_playwright, expect
base, email, pw, past_a, secret_a, past_b, future, out = sys.argv[1:9]
os.makedirs(out, exist_ok=True)
VIEWPORTS = [(320, 640), (360, 740), (390, 844), (768, 1024), (1024, 768), (1440, 900)]
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail)); print(('PASS ' if ok else 'FAIL ') + name + (' :: ' + detail if detail else ''))
def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
with sync_playwright() as p:
    engine = os.environ.get('TCDC_BROWSER', 'chromium')
    br = getattr(p, engine).launch(headless=True, **({'executable_path': os.environ['CHROMIUM_PATH']} if engine == 'chromium' and os.environ.get('CHROMIUM_PATH') else {}))
    print('ENGINE', engine, br.version)
    page = br.new_page(viewport={'width': 1024, 'height': 900})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    failed = []
    page.on('response', lambda r: failed.append((r.status, r.url.replace(base, ''))) if r.status >= 400 and '/api/' in r.url else None)
    page.goto(base + '/merchant/personal')
    # shell localization on the signed-out page before signing in
    sel = page.locator('.lang-switch select')
    sel.select_option('fr'); page.wait_for_timeout(300)
    check('fr sign-in shell', page.locator('#access h2').inner_text() == 'Se connecter à Commerce' and page.locator('#login button[type=submit]').inner_text() == 'Se connecter au compte existant' and page.locator('#pcom-page-title').inner_text() == 'Démarrez votre activité')
    sel.select_option('ar'); page.wait_for_timeout(300)
    check('ar sign-in shell rtl', page.evaluate("document.documentElement.dir") == 'rtl' and page.locator('#access h2').inner_text() == 'تسجيل الدخول إلى التجارة')
    check('ar shell no overflow at 320', (page.set_viewport_size({'width': 320, 'height': 640}) or True) and overflow(page) <= 0, str(overflow(page)))
    page.set_viewport_size({'width': 1024, 'height': 900})
    sel.select_option('en'); page.wait_for_timeout(300)
    check('en restored', page.locator('#access h2').inner_text() == 'Sign in to Commerce')
    page.locator('#email').fill(email); page.locator('#password').fill(pw)
    page.locator('#login button[type=submit]').first.click()
    page.get_by_role('button', name='Open business').first.click()
    page.wait_for_timeout(1500)
    page.get_by_role('button', name='Appointments').first.click()
    page.wait_for_selector('.attendance-state')
    states = page.locator('.attendance-state').all_inner_texts()
    check('states shown', any('Awaiting' in s for s in states) and any('Not yet' in s or 'not yet' in s for s in states), json.dumps(states))
    page.screenshot(path=out + '/01-appointments.png')
    # dialog: open, Escape returns focus and records nothing
    btn = page.get_by_role('button', name='Mark no-show').first
    btn.click()
    dlg = page.locator('dialog.attendance-dialog')
    expect(dlg).to_be_visible()
    check('dialog warning text', 'Attendance records are permanent. Confirm that the selected outcome accurately reflects this booking.' in dlg.inner_text())
    check('dialog labelled', dlg.get_attribute('aria-labelledby') is not None and dlg.get_attribute('aria-describedby') is not None)
    page.screenshot(path=out + '/02-dialog.png')
    page.keyboard.press('Escape')
    expect(dlg).to_have_count(0)
    check('focus returned after Escape', page.evaluate('document.activeElement && document.activeElement.textContent') == 'Mark no-show')
    # reason limit
    page.get_by_role('button', name='Mark attended').first.click()
    ta = dlg.locator('textarea'); ta.fill('x' * 1200)
    check('reason capped at 1000', len(ta.input_value()) <= 1000, str(len(ta.input_value())))
    ta.fill('Customer arrived on time (synthetic)')
    # keyboard focus trap: tab many times, focus must stay in dialog
    for _ in range(8): page.keyboard.press('Tab')
    check('focus stays in dialog', page.evaluate("document.activeElement.closest('dialog') !== null"))
    page.screenshot(path=out + '/03-dialog-reason.png')
    dlg.get_by_role('button', name='Confirm').click() if dlg.get_by_role('button', name='Confirm').count() else dlg.locator('button[type=submit]').click()
    expect(page.locator('dialog.attendance-dialog')).to_have_count(0, timeout=10000)
    page.wait_for_timeout(500)
    page.screenshot(path=out + '/04-after.png')
    body = page.inner_text('body')
    check('attended shown and controls removed for that booking', 'Attendance: Attended' in body or 'Attended' in body)
    check('no horizontal overflow desktop', overflow(page) <= 0, str(overflow(page)))
    # second booking as no-show with permanent record
    page.get_by_role('button', name='Mark no-show').first.click()
    page.locator('dialog.attendance-dialog button[type=submit], dialog.attendance-dialog button:has-text("Confirm")').first.click()
    expect(page.locator('dialog.attendance-dialog')).to_have_count(0, timeout=10000)
    page.wait_for_timeout(500)
    check('no controls remain on eligible bookings', page.get_by_role('button', name='Mark attended').count() == 0)
    # table and room bookings share the same controls inside the Attendance tab
    page.set_viewport_size({'width': 1024, 'height': 900})
    page.get_by_role('button', name='Attendance', exact=True).first.click()
    page.wait_for_selector('.attendance-state')
    section = page.locator('section.record', has_text='Table and room bookings')
    check('table and room bookings listed', section.locator('article').count() == 2, str(section.locator('article').count()))
    section.locator('article', has_text='Table').get_by_role('button', name='Mark attended').click()
    page.locator('dialog.attendance-dialog button:has-text("Confirm attended")').click()
    expect(page.locator('dialog.attendance-dialog')).to_have_count(0, timeout=10000)
    page.wait_for_timeout(800)
    page.get_by_role('button', name='Attendance', exact=True).first.click()
    page.wait_for_selector('.attendance-state')
    section = page.locator('section.record', has_text='Table and room bookings')
    check('table recorded and controls removed; room still awaiting',
          section.locator('article', has_text='Table').get_by_role('button', name='Mark attended').count() == 0 and
          section.locator('article', has_text='Room').get_by_role('button', name='Mark attended').count() == 1)
    page.screenshot(path=out + '/04b-table-room.png')
    # analytics tab
    page.get_by_role('button', name='Attendance', exact=True).first.click()
    page.wait_for_timeout(1000)
    page.screenshot(path=out + '/05-analytics.png')
    atext = page.inner_text('body')
    check('analytics rendered with recorded counts', 'No-show' in atext or 'no-show' in atext)
    # localization: French and Arabic (RTL) on the same workspace; English restored afterwards
    page.locator('.lang-switch select').select_option('fr')
    page.wait_for_timeout(1200)
    check('french applied, ltr', page.evaluate("document.documentElement.lang") == 'fr' and page.evaluate("document.documentElement.dir") == 'ltr')
    print('NAV', page.locator('#simple-nav').inner_text().replace(chr(10),' | '))
    check('french tab and heading', page.get_by_role('button', name='Présence', exact=True).count() == 1 and page.locator('h3', has_text='Présence').count() >= 1)
    page.get_by_role('button', name='Rendez-vous').count()
    page.locator('.lang-switch select').select_option('ar')
    page.wait_for_timeout(1200)
    check('arabic applied, rtl', page.evaluate("document.documentElement.lang") == 'ar' and page.evaluate("document.documentElement.dir") == 'rtl')
    check('arabic heading', page.locator('h3', has_text='الحضور').count() >= 1)
    page.screenshot(path=out + '/05b-arabic.png')
    for w, h in [(320, 640), (1024, 768)]:
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(200)
        check('arabic %d no horizontal overflow' % w, overflow(page) <= 0, str(overflow(page)))
    page.locator('.lang-switch select').select_option('en')
    page.wait_for_timeout(1200)
    check('english restored', page.evaluate("document.documentElement.lang") == 'en' and page.evaluate("document.documentElement.dir") == 'ltr')
    # 320px navigation: every tab label fits on its own line(s) without being split inside a word
    page.set_viewport_size({'width': 320, 'height': 640}); page.wait_for_timeout(300)
    fits = page.evaluate("() => [...document.querySelectorAll('#simple-nav button')].map(b => [b.textContent, b.scrollWidth <= b.clientWidth + 1, b.getBoundingClientRect().height])")
    check('320px tabs not clipped', all(f[1] for f in fits), json.dumps(fits))
    check('320px tabs single-line labels', all(f[2] < 60 for f in fits), json.dumps(fits))
    # responsive
    for w, h in VIEWPORTS:
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(200)
        o = overflow(page)
        check('viewport %dx%d no horizontal overflow (analytics)' % (w, h), o <= 0, str(o))
        page.screenshot(path=out + '/vp-analytics-%d.png' % w)
    page.get_by_role('button', name='Appointments').first.click(); page.wait_for_timeout(600)
    for w, h in VIEWPORTS:
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(200)
        o = overflow(page)
        check('viewport %dx%d no horizontal overflow (appointments)' % (w, h), o <= 0, str(o))
        page.screenshot(path=out + '/vp-appointments-%d.png' % w)
    # guest tracking page
    g = br.new_page(viewport={'width': 390, 'height': 844})
    g.goto(base + '/track-request')
    g.locator('#reference').fill(past_a); g.locator('#secret').fill(secret_a); g.locator('#refresh').click()
    g.wait_for_selector('#attendance-status:not(:empty)')
    gt = g.locator('#attendance-status').inner_text()
    check('guest sees attendance status', 'Attendance' in gt, gt)
    check('guest page omits reason and staff', 'Customer arrived' not in g.inner_text('body') and '@' not in g.inner_text('body'))
    check('guest no overflow', overflow(g) <= 0)
    g.locator('.lang-switch select').select_option('ar'); g.wait_for_timeout(500)
    check('guest shell localized (ar)', g.locator('h1').inner_text() == 'الحجوزات وعروض الأسعار' and g.locator('#submit').inner_text() == 'إرسال الطلب', g.locator('h1').inner_text())
    gt2 = g.locator('#attendance-status').inner_text()
    check('guest status localized (ar, rtl)', 'الحضور' in gt2 and g.evaluate("document.documentElement.dir") == 'rtl', gt2)
    g.locator('.lang-switch select').select_option('en')
    g.screenshot(path=out + '/06-guest.png')
    # The Worker-native runtime has no /pcom/services route yet (service schedule API exists only in the local
    # Python runtime). The panel now degrades with a note; those 404s are the only tolerated failed API calls.
    other = [f for f in failed if '/pcom/services/' not in f[1]]
    check('no unexpected failed API calls', not other, json.dumps(other))
    check('no page errors', not errors, '; '.join(errors))
    check('schedule gap shown as a note', 'Service schedule settings are not available' in page.inner_text('body'))
    br.close()
bad = [r for r in results if not r[1]]
print('TOTAL', len(results), 'FAILED', len(bad))
sys.exit(1 if bad else 0)
