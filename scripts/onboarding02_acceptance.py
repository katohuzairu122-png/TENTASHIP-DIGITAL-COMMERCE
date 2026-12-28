#!/usr/bin/env python3
"""TCDC-UAT-01/02 beginner onboarding on the LOCAL synthetic Worker (scripts/direct02/serve.mjs). Real browser, mobile and desktop.
Sign-in, registration wizard, recovery, additional business from the authenticated selector; existing merchants never re-register.
Synthetic data only; not hosted, WCAG or production certification."""
import sys, os, json, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from playwright.sync_api import sync_playwright, expect
from onboarding_helpers import pick, register, add_business
world = json.loads(sys.argv[1]); base = world['base']; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
browser_name = os.environ.get('TCDC_BROWSER', 'chromium'); results = []
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def no_overflow(page): return page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')
with sync_playwright() as p:
    kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if browser_name == 'chromium' else {}
    br = getattr(p, browser_name).launch(**kw); errors = []
    def ctx(w, h):
        c = br.new_context(viewport={'width': w, 'height': h}); pg = c.new_page(); pg.on('pageerror', lambda e: errors.append(str(e))); return pg
    for label, (w, h) in {'mobile': (390, 844), 'desktop': (1280, 900)}.items():
        pg = ctx(w, h); pg.goto(base + '/merchant/personal')
        # 1. Sign-in screen is its own screen: no registration fields
        expect(pg.get_by_role('heading', name='Sign in to Tentaship')).to_be_visible(timeout=20000)
        check(label + ': sign-in screen shows only sign-in, recovery link and the create-account / explore links', pg.get_by_label('Email address', exact=True).is_visible() and pg.get_by_label('Password', exact=True).is_visible() and pg.get_by_role('button', name='Forgot password?').is_visible() and pg.get_by_role('button', name='Create an account').is_visible() and pg.get_by_role('link', name='Explore businesses').is_visible() and not pg.locator('#setup').is_visible() and pg.get_by_label('Full name').count() == 1 and not pg.get_by_label('Full name').is_visible())
        check(label + ': no horizontal overflow on sign-in', no_overflow(pg)); pg.screenshot(path=str(out / (label + '-01-sign-in.png')), full_page=True)
        pg.get_by_label('Password', exact=True).fill('x' * 12); pg.get_by_role('button', name='Show').first.click(); check(label + ': password can be revealed and hidden again', pg.locator('#password').get_attribute('type') == 'text'); pg.get_by_role('button', name='Hide').first.click(); check(label + ': hidden again', pg.locator('#password').get_attribute('type') == 'password')
        # 2. Recovery is a separate screen
        pg.get_by_role('button', name='Forgot password?').click(); expect(pg.get_by_role('heading', name='Forgot password?')).to_be_visible(timeout=20000)
        check(label + ': recovery is a distinct screen (sign-in hidden)', not pg.locator('#access').is_visible() and pg.get_by_role('button', name='Send reset link').is_visible()); pg.screenshot(path=str(out / (label + '-02-recovery.png')), full_page=True)
        pg.locator('#recovery').get_by_label('Email address').fill('nobody@example.invalid'); pg.get_by_role('button', name='Send reset link').click(); expect(pg.locator('#status')).to_contain_text('If an account exists', timeout=20000)
        check(label + ': recovery response does not reveal whether the account exists', 'If an account exists' in pg.locator('#status').inner_text())
        pg.get_by_role('button', name='Back to sign in').click(); expect(pg.get_by_role('heading', name='Sign in to Tentaship')).to_be_visible()
        # 3. Registration (EMAIL-01-R02): the account first, then the first business as a separate step. This local server has no email provider, so there is no verification gate.
        pg.get_by_role('button', name='Create an account').click(); expect(pg.locator('#setup-title')).to_have_text('Create your account')
        check(label + ': registration asks for the account only (no business fields, no step count) and sign-in is hidden', not pg.locator('#business-name').is_visible() and not pg.locator('#wiz-step-label').is_visible() and not pg.locator('#access').is_visible())
        pg.get_by_role('button', name='Create account', exact=True).click(); check(label + ': empty required fields block creation', pg.locator('#setup-title').inner_text() == 'Create your account')
        pg.screenshot(path=str(out / (label + '-03-register-step1.png')), full_page=True)
        pg.locator('#reg-name').fill('Synthetic Newcomer'); pg.locator('#reg-email').fill('newcomer-' + label + '@example.invalid'); pg.locator('#reg-password').fill('synthetic-newcomer-pass')
        pg.get_by_role('button', name='Create account', exact=True).click(); expect(pg.locator('#setup-title')).to_have_text('Your details', timeout=25000)
        check(label + ': the first-business wizard is step 1 of 4 and carries the name from registration', pg.locator('#wiz-step-label').inner_text() == 'Step 1 of 4' and pg.locator('#account-name').input_value() == 'Synthetic Newcomer')
        pg.locator('#phone').fill('+256000000000'); pg.get_by_role('button', name='Continue').click(); expect(pg.locator('#setup-title')).to_have_text('Tell us about your business')
        check(label + ': step 2 uses visual choices for what the business offers', pg.locator('#choice-activity button').count() == 4 and pg.locator('#choice-activity button[aria-checked=true]').count() == 1)
        pg.get_by_label('Business name').fill('Newcomer Tailoring'); pick(pg, 'activity', 'services'); check(label + ': choice is announced as selected', pg.locator('#choice-activity button[data-v=services]').get_attribute('aria-checked') == 'true')
        pg.screenshot(path=str(out / (label + '-04-register-step2.png')), full_page=True)
        pg.get_by_role('button', name='Continue').click(); expect(pg.locator('#setup-title')).to_have_text('Ownership and location')
        opts = pg.locator('#country option').all_inner_texts(); check(label + ': country is a name list, not a code box', 'Uganda' in opts and 'Kenya' in opts and 'UG' not in opts and pg.locator('#country').evaluate('e=>e.tagName') == 'SELECT')
        check(label + ': workspace configuration is hidden from beginners', not pg.locator('#workspace').is_visible() and pg.locator('#workspace').input_value() == 'personal')
        pg.locator('#country').select_option('KE'); check(label + ': time zone is suggested from the country', pg.locator('#timezone').input_value() == 'Africa/Nairobi')
        pg.locator('#timezone').select_option('Africa/Kampala'); pg.locator('#country').select_option('TZ'); check(label + ': a manual time zone is not overwritten by later suggestions', pg.locator('#timezone').input_value() == 'Africa/Kampala')
        pick(pg, 'legal', 'sole_proprietor'); pick(pg, 'operating', 'physical'); pg.screenshot(path=str(out / (label + '-05-register-step3.png')), full_page=True)
        pg.get_by_role('button', name='Continue').click(); expect(pg.locator('#setup-title')).to_have_text('Review and create')
        txt = pg.locator('#setup').inner_text(); check(label + ': review states declarations are not verified and the business starts private', 'declared, not verified' in txt and 'private draft' in txt and 'not verified' in txt and 'Newcomer Tailoring' in txt)
        check(label + ': review shows no overflow', no_overflow(pg)); pg.screenshot(path=str(out / (label + '-06-register-review.png')), full_page=True)
        pg.get_by_role('button', name='Back').click(); expect(pg.locator('#setup-title')).to_have_text('Ownership and location'); pg.get_by_role('button', name='Continue').click()
        pg.get_by_role('button', name='Create private business').click(); expect(pg.locator('#simple-nav')).to_be_visible(timeout=25000)
        check(label + ': the first business opens straight into its own private dashboard', 'Newcomer Tailoring' in pg.locator('#simple-workspace').inner_text())
        pg.get_by_role('button', name='My businesses', exact=True).click(); expect(pg.get_by_role('heading', name='My businesses')).to_be_visible(timeout=25000)
        check(label + ': the new business is a private Draft', pg.locator('article.business-card').filter(has_text='Newcomer Tailoring').locator('.status-chip').inner_text() == 'Draft'); pg.screenshot(path=str(out / (label + '-07-selector-new-account.png')), full_page=True)

        # 4. Add another business from the authenticated selector: no account fields again
        pg.get_by_role('button', name='Add another business').click(); expect(pg.locator('#setup-title')).to_have_text('Add another business')
        check(label + ': extra business wizard has 3 steps and no account fields', pg.locator('#wiz-step-label').inner_text() == 'Step 1 of 3' and not pg.get_by_label('Full name').is_visible() and not pg.get_by_label('Phone number').is_visible())
        pg.screenshot(path=str(out / (label + '-08-add-business.png')), full_page=True)
        add_business(pg, 'Newcomer Cakes ' + label, 'products', ownership='individual', operating='home')
        expect(pg.locator('#simple-nav')).to_be_visible(timeout=25000); check(label + ': the new business opens straight into its own private dashboard', 'Newcomer Cakes' in pg.locator('#simple-workspace').inner_text())
        pg.screenshot(path=str(out / (label + '-08b-new-business-dashboard.png')), full_page=True); pg.get_by_role('button', name='My businesses', exact=True).click(); expect(pg.get_by_role('heading', name='My businesses')).to_be_visible(timeout=25000)
        check(label + ': two businesses under the one account, both Draft', pg.locator('article.business-card').count() == 2 and all(c.locator('.status-chip').inner_text() == 'Draft' for c in pg.locator('article.business-card').all()))
        pg.screenshot(path=str(out / (label + '-09-selector-two.png')), full_page=True)
    # 5. Existing merchants sign in without registering; their public links and QR stay valid; new draft is not public
    ex = ctx(390, 844); ex.goto(base + '/merchant/personal'); ex.get_by_label('Email address', exact=True).fill(world['merchant']['email']); ex.get_by_label('Password', exact=True).fill(world['merchant']['password'])
    ex.get_by_role('button', name='Sign in to existing account').click(); expect(ex.get_by_role('heading', name='My businesses')).to_be_visible(timeout=20000)
    check('existing merchant signs in without registration and sees all three published businesses', ex.locator('article.business-card').count() == 3 and ex.locator('article.business-card .status-chip').all_inner_texts() == ['Published'] * 3)
    add_business(ex, 'Delta Draft Shop', 'products'); expect(ex.locator('#simple-nav')).to_be_visible(timeout=25000); ex.get_by_role('button', name='My businesses', exact=True).click(); expect(ex.get_by_role('heading', name='My businesses')).to_be_visible(timeout=25000)
    check('a fourth business under the existing account is a private Draft; the others stay Published', sorted(ex.locator('article.business-card .status-chip').all_inner_texts()) == ['Draft', 'Published', 'Published', 'Published'])
    cu = ctx(390, 844)
    for k in ('alpha', 'beta', 'gamma'):
        cu.goto(base + '/s/' + world['aliases'][k]); check('public link of ' + k + ' still opens its own menu after a new business is added', cu.url == base + '/shop/' + world['businesses'][k] and world['items'][k] in cu.content())
    check('no uncaught page errors', not errors)
    br.close()
json.dump(results, open(out / 'results.json', 'w'), indent=1); print('ALL %d CHECKS PASSED' % len(results))
