"""Real-browser recovery and email-verification acceptance (synthetic data, synthetic mailer).
Usage: base unverified_email unverified_pw recover_email new_pw evidence_dir"""
import sys, os, json
from playwright.sync_api import sync_playwright, expect
base, v_email, v_pw, r_email, new_pw, out = sys.argv[1:7]
os.makedirs(out, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail)); print(('PASS ' if ok else 'FAIL ') + name + (' :: ' + detail if detail else ''))
def overflow(page):
    return page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
def last_link(page, to):
    msgs = [m for m in page.request.get(base + '/__test/outbox').json() if m['to'] == to]
    return msgs[-1]['link'].replace('https://tcdc.invalid', base) if msgs else None
def wait(page, sel, text):
    # Locator assertions only: the CSP forbids the string evaluation wait_for_function relies on.
    expect(page.locator(sel)).to_contain_text(text, timeout=15000)
def status(page): return page.locator('#status').inner_text()
def open_account(page):
    page.get_by_role('button', name='Account', exact=True).wait_for(state='visible', timeout=15000)
    if not page.locator('#account-security').is_visible(): page.get_by_role('button', name='Account', exact=True).click()

def login(page, e, pw):
    page.locator('#email').fill(e); page.locator('#password').fill(pw); page.locator('#login button[type=submit]').first.click()
with sync_playwright() as p:
    engine = os.environ.get('TCDC_BROWSER', 'chromium')
    br = getattr(p, engine).launch(headless=True, **({'executable_path': os.environ['CHROMIUM_PATH']} if engine == 'chromium' and os.environ.get('CHROMIUM_PATH') else {}))
    print('ENGINE', engine, br.version)
    page = br.new_page(viewport={'width': 1024, 'height': 900})
    errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
    # --- forgot password -------------------------------------------------------------------
    page.goto(base + '/merchant/personal')
    page.get_by_role('button', name='Forgot password?').click()
    check('recovery panel shown, sign-in hidden', page.locator('#recovery h2').inner_text() == 'Forgot password?' and page.locator('#access').is_hidden())
    for width in (320, 390, 1024):
        page.set_viewport_size({'width': width, 'height': 800}); check('recovery panel no overflow at %d' % width, overflow(page) <= 0)
    page.locator('#recovery input[type=email]').fill('nobody@example.invalid'); page.get_by_role('button', name='Send reset link').click()
    wait(page, '#status', 'reset link was sent')
    unknown_msg = status(page)
    page.locator('#recovery input[type=email]').fill(r_email)
    with page.expect_response(lambda r: '/recovery/request' in r.url) as second:
        page.get_by_role('button', name='Send reset link').click()
    check('second request answered 200', second.value.status == 200)
    wait(page, '#status', 'reset link was sent')  # the page blanks the status while the request runs; wait for the final text instead of racing the response event
    final_msg = status(page)
    check('same message for unknown and known address', final_msg == unknown_msg, final_msg)
    link = last_link(page, r_email)
    check('mail was captured only for the real address', link is not None and last_link(page, 'nobody@example.invalid') is None)
    check('secret travels in the URL fragment', link is not None and '#recover=' in link and '?' not in link)
    page.goto(link)
    page.wait_for_selector('#recovery', state='visible')
    check('fragment removed from the address bar', page.evaluate('location.hash') == '')
    check('reset panel shown', page.locator('#recovery h2').inner_text() == 'Choose a new password')
    page.locator('#recovery input[type=password]').fill(new_pw); page.get_by_role('button', name='Set new password').click()
    wait(page, '#status', 'Password reset')
    page.screenshot(path=out + '/01-reset-done.png')
    page.goto(link); page.wait_for_selector('#recovery', state='visible')
    page.locator('#recovery input[type=password]').fill(new_pw); page.get_by_role('button', name='Set new password').click()
    wait(page, '#status', 'invalid, expired or already used')
    check('reused link reports a safe localized error', 'invalid, expired or already used' in status(page) and 'Refresh the workspace' not in status(page), status(page))
    page.goto(base + '/merchant/personal')
    login(page, r_email, new_pw); open_account(page); page.wait_for_selector('#account-security', state='visible', timeout=15000)
    wait(page, '#email-verification', 'Email verified')
    check('reset also confirms the mailbox', 'Email verified' in page.locator('#email-verification').inner_text())
    # --- email verification ----------------------------------------------------------------
    page.context.clear_cookies(); page.goto(base + '/merchant/personal'); login(page, v_email, v_pw)  # switching account: drop the previous account's session cookie
    open_account(page); page.wait_for_selector('#account-security', state='visible', timeout=15000)
    wait(page, '#email-verification', 'Email not yet verified')
    check('unverified state shown with a send button', page.get_by_role('button', name='Send verification email').is_visible())
    with page.expect_response(lambda r: '/verify-email/request' in r.url):
        page.get_by_role('button', name='Send verification email').click()
    wait(page, '#status', 'Verification email requested')
    vlink = last_link(page, v_email); check('verification mail captured', vlink is not None and '#verify=' in vlink)
    v2 = br.new_page(viewport={'width': 390, 'height': 844}); v2.on('pageerror', lambda e: errors.append(str(e)))
    # R01 confirms an emailed verification link automatically via POST, without a second click.
    # Subscribe before navigation: the transient confirmation panel may already be gone by goto's return.
    def verify_post(response):
        return response.url == base + '/api/v1/auth/verify-email/confirm' and response.request.method == 'POST'
    with v2.expect_response(verify_post) as confirmation:
        v2.goto(vlink)
    check('opening the link automatically confirms via POST', confirmation.value.status == 200 and confirmation.value.json().get('status') == 'email_verified')
    wait(v2, '#status', 'Email address confirmed. Sign in to continue.')
    check('verify link clears the fragment', v2.evaluate('location.hash') == '')
    check('confirmed signed-out page shows sign-in', v2.locator('#recovery').count() == 0 and v2.locator('#access').is_visible())
    check('confirmed page contained at 390', overflow(v2) <= 0)
    v2.screenshot(path=out + '/02-verified.png')
    # A second navigation to the same link must fail, not verify again.
    with v2.expect_response(verify_post) as replay:
        v2.goto(vlink)
    check('reused verification link rejected', replay.value.status == 400)
    wait(v2, '#status', 'invalid, expired or already used')
    check('reused verification link clears the fragment', v2.evaluate('location.hash') == '')
    page.reload(); open_account(page); check('reload resumes the same signed-in account without asking for the password', page.locator('#access').is_hidden()); page.wait_for_selector('#account-security', state='visible', timeout=15000)
    wait(page, '#email-verification', 'Email verified')
    check('verified state persisted after sign-in', 'Email verified' in page.locator('#email-verification').inner_text())
    # --- localization ----------------------------------------------------------------------
    page.context.clear_cookies()  # the signed-in session now resumes after a reload; this section needs the signed-out screen
    page.goto(base + '/merchant/personal'); page.locator('.lang-switch select').select_option('fr'); page.wait_for_timeout(300)
    page.get_by_role('button', name='Mot de passe oublié ?').click()
    check('fr recovery panel', page.locator('#recovery h2').inner_text() == 'Mot de passe oublié ?')
    check('no page errors', not errors, '; '.join(errors))
    br.close()
bad = [r for r in results if not r[1]]
print('TOTAL', len(results), 'FAILED', len(bad))
sys.exit(1 if bad else 0)
