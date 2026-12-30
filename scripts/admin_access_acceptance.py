#!/usr/bin/env python3
"""Institutional administrator access acceptance on the LOCAL synthetic Worker (scripts/uat02/serve.mjs with no pre-made operator).
The owner-run admin tool is stood in for by the SAME planner (scripts/staging-exec-admin/plan.mjs) applied to the local D1 through a control pipe.
Real browser: activation, authenticator setup, sign-in, authority enable, Control Console, Governance workspace, first-business approval,
friendly errors, merchant separation. Synthetic data only; not hosted staging, WCAG or production certification."""
import sys, os, json, time, hmac, hashlib, struct, base64, subprocess, pathlib, re, urllib.request, urllib.error
from playwright.sync_api import sync_playwright, expect
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
bname = os.environ.get('TCDC_BROWSER', 'chromium')
env = dict(os.environ, TCDC_NO_OPERATOR='1', TCDC_OWNER_CONTROL='1')
srv = subprocess.Popen(['node', 'scripts/uat02/serve.mjs'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
def line():
    while True:
        l = srv.stdout.readline()
        if not l: raise SystemExit('server ended')
        if l.startswith('{'): return json.loads(l)
world = line(); base = world['base']; assert world['operator'] is None
def owner(action, *args):
    srv.stdin.write(json.dumps({'action': action, 'args': list(args)}) + '\n'); srv.stdin.flush(); r = line()
    assert 'owner_result' in r, r; return r['owner_result']
results = []
def shot(pg, name):
    # Screenshots are evidence only; a slow renderer must not fail behavioural checks. Skips are reported.
    try: pg.screenshot(path=str(out / name), timeout=15000)
    except Exception as e: print('NOTE screenshot skipped:', name, type(e).__name__, flush=True)
def check(name, cond):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name, flush=True); assert cond, name
def totp(seed, counter):
    h = hmac.new(seed, struct.pack('>Q', counter), hashlib.sha1).digest(); o = h[19] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 1000000)
used = set()
def code_for(seed):
    while True:
        n = int(time.time() // 30)
        for c in (n + 1, n, n - 1):
            if c not in used and c > max(used, default=-1):
                used.add(c); return totp(seed, c)
        time.sleep(1)
def api(path, method='GET', data=None, token=None):
    req = urllib.request.Request(base + path, method=method, data=None if data is None else json.dumps(data).encode(), headers={**({'Authorization': 'Bearer ' + token} if token else {}), **({'Content-Type': 'application/json'} if data is not None else {})})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
EMAIL, PW = 'owner@example.invalid', 'synthetic-owner-pass-1'
try:
    with sync_playwright() as p:
        kw = {'executable_path': os.getenv('CHROMIUM_PATH', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome')} if bname == 'chromium' else {}
        br = getattr(p, bname).launch(**kw); errors = []
        ctx = br.new_context(viewport={'width': 1280, 'height': 900}); page = ctx.new_page(); page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
        mob = br.new_context(viewport={'width': 390, 'height': 844}).new_page()
        # 0. posture and friendly sign-in failure
        page.goto(base + '/platform'); expect(page.get_by_role('heading', name='Administrator access')).to_be_visible()
        check('legacy synthetic access is hidden (no legacy credentials, no named authority)', not page.locator('#legacy-access').is_visible())
        page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW); page.get_by_label('Authenticator code', exact=True).fill('123456')
        page.get_by_role('button', name='Sign in with MFA').click(); expect(page.locator('#status')).to_contain_text("We couldn't sign you in", timeout=15000)
        txt = page.locator('#status').inner_text()
        check('failed sign-in shows a plain-language message without raw codes or account hints', 'invalid_credentials' not in txt and 'exist' not in txt.lower() and 'authenticator' in txt)
        shot(page, 'a01-signin-friendly-error.png')
        mob.goto(base + '/platform'); shot(mob, 'a02-signin-mobile.png')
        check('mobile sign-in has no horizontal overflow', mob.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'))
        # 1. owner issues the account (owner-run tool); activation page sets the owner's own password
        iss = owner('issue', EMAIL, 'Platform owner', 'operator'); acc = iss['expected']['id']
        page.get_by_role('button', name='Activate account').click()
        page.get_by_label('Activation code').fill('x' * 43); page.locator('#activation-password').fill(PW); page.locator('#activation-password2').fill(PW)
        page.get_by_role('button', name='Set password').click(); expect(page.locator('#status')).to_contain_text("isn't valid or has expired", timeout=15000)
        check('wrong activation code gets a clear message', 'invalid_enrollment' not in page.locator('#status').inner_text())
        page.get_by_label('Activation code').fill(iss['secret']); page.locator('#activation-password2').fill('different-password-123')
        page.get_by_role('button', name='Set password').click(); expect(page.locator('#status')).to_contain_text('do not match')
        page.locator('#activation-password2').fill(PW); page.get_by_role('button', name='Set password').click()
        expect(page.locator('#tab-mfa')).to_be_visible(timeout=15000); expect(page.locator('#status')).to_contain_text('Password set')
        check('activation moves to authenticator setup and clears the activation form', page.get_by_label('Activation code').input_value() == '')
        shot(page, 'a03-activated.png')
        # 2. authenticator setup
        auth = owner('authorize', acc)
        page.locator('#mfa-email').fill(EMAIL); page.locator('#mfa-password').fill(PW); page.locator('#mfa-authorization').fill(auth['secret'])
        page.get_by_role('button', name='Create authenticator key').click(); expect(page.locator('#mfa-confirm-form')).to_be_visible(timeout=15000)
        seed = base64.b32decode(page.locator('#mfa-seed').inner_text().replace(' ', '').strip() + '=' * ((8 - len(page.locator('#mfa-seed').inner_text().replace(' ', '').strip()) % 8) % 8))
        check('authenticator key is shown once and password fields were cleared', len(seed) == 20 and page.locator('#mfa-password').input_value() == '')
        shot(page, 'a04-authenticator-key.png')
        page.locator('#mfa-code').fill('000000'); page.get_by_role('button', name='Confirm authenticator').click(); expect(page.locator('#status')).to_contain_text("We couldn't sign you in")
        page.locator('#mfa-code').fill(code_for(seed)); page.get_by_role('button', name='Confirm authenticator').click()
        expect(page.locator('#tab-signin')).to_be_visible(timeout=15000); check('seed is wiped from the page after confirmation', page.locator('#mfa-seed').inner_text() == '')
        # 3. sign in: operator must turn on named authority (one-way) before the console opens
        page.locator('#institutional-password').fill(PW); page.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); page.get_by_role('button', name='Sign in with MFA').click()
        expect(page.locator('#authority-panel')).to_be_visible(timeout=25000); shot(page, 'a05-authority-step.png')
        check('console stays closed until named authority is on', not page.locator('#review-centre').is_visible())
        page.get_by_role('button', name='Turn on named authority').click(); expect(page.locator('#console-nav')).to_be_visible(timeout=25000); page.locator('#console-nav').get_by_role('button', name='Approvals', exact=True).click(); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending', timeout=25000)
        check('Control Console opens for the named operator', page.locator('#workspace').is_visible())
        shot(page, 'a06-console.png')
        page.reload(); check('legacy access stays hidden after named authority is on', not page.locator('#legacy-access').is_visible())
        s, d = api('/api/v1/institutional/status'); check('public status reports named authority on, legacy off', s == 200 and d == {'named_authority': True, 'legacy_access_available': False})
        # 4. merchant separation and first-business approval
        s, m = api('/api/v1/auth/login', 'POST', world['merchant']); mt = m['access_token']
        check('merchant session cannot use institutional or platform routes', api('/api/v1/platform/controls', token=mt)[0] == 401 and api('/api/v1/institutional/authority/activate', 'POST', {}, mt)[0] == 401)
        s, r = api('/api/v1/businesses/' + world['businesses']['alpha'] + '/pcom/publication/reviews', 'POST', {'kind': 'first_business', 'request_key': 'a' * 32}, mt); check('merchant submits first business for review', s in (200, 201))
        page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW); page.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); page.get_by_role('button', name='Sign in with MFA').click()
        expect(page.locator('#console-nav')).to_be_visible(timeout=25000); page.locator('#console-nav').get_by_role('button', name='Approvals', exact=True).click(); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending 1', timeout=25000)
        page.get_by_role('button', name='Review business — Alpha Coffee House').click(); expect(page.locator('#review-detail')).to_contain_text('First business publication', timeout=20000)
        page.locator('#review-detail').get_by_label('Decision reason').fill('Synthetic acceptance approval'); page.locator('#review-detail').get_by_role('button', name='Approve', exact=True).click()
        expect(page.locator('#review-detail')).to_have_text('', timeout=25000); expect(page.locator('#status')).to_have_text('Approved. The business can now publish.', timeout=25000); check('approval shows a clear confirmation message', True); page.get_by_role('button', name='Refresh all').click(); expect(page.locator('#review-counts')).to_contain_text('Approved 1', timeout=25000)
        nav = page.locator('#console-nav')
        check('console shows one section at a time: Approvals open, overview tiles and promotions closed', page.locator('#review-centre').is_visible() and not page.locator('#tc-counts').is_visible() and not page.locator('#promotion-panel').is_visible())
        check('Refresh all stays reachable from every section', page.get_by_role('button', name='Refresh all').is_visible())
        check('section menu offers Overview, Businesses, Approvals, Promotions, Reports, Controls and Audit to a named operator; Team stays hidden without a bound founding owner', all(nav.get_by_role('button', name=n, exact=True).is_visible() for n in ('Overview', 'Businesses', 'Approvals', 'Promotions', 'Reports', 'Controls', 'Audit')) and not nav.get_by_role('button', name='Team', exact=True).is_visible())
        nav.get_by_role('button', name='Promotions', exact=True).click(); check('Promotions section opens for the named operator', page.locator('#promotion-panel').is_visible() and not page.locator('#review-centre').is_visible())
        nav.get_by_role('button', name='Overview', exact=True).click(); expect(page.locator('#tc-counts')).to_be_visible(timeout=10000)
        check('display-only lifecycle and health rows draw no arrow', page.locator('#tc-lifecycle .r02-row').count() == 7 and page.evaluate("() => [...document.querySelectorAll('#tc-lifecycle .r02-row,#tc-health .r02-row')].every(r => getComputedStyle(r, '::after').display === 'none')"))
        check('overview fits the viewport', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        nav.get_by_role('button', name='Approvals', exact=True).click()
        check('named administrator approved the first business publication', True)
        shot(page, 'a07-approved.png')
        # 5. Governance workspace with the same named identity
        g = ctx.new_page(); g.on('dialog', lambda d: d.accept()); g.on('pageerror', lambda e: errors.append(str(e))); g.goto(base + '/platform/governance')
        check('governance legacy access hidden', not g.locator('#legacy-access').is_visible())
        g.locator('#institutional-email').fill(EMAIL); g.locator('#institutional-password').fill('wrong-password-xx'); g.get_by_label('Authenticator code', exact=True).fill('123456'); g.get_by_role('button', name='Sign in with MFA').click()
        expect(g.locator('#status')).to_contain_text("We couldn't sign you in", timeout=15000); check('governance shows the same plain-language error', 'invalid_credentials' not in g.locator('#status').inner_text())
        g.locator('#institutional-email').fill(EMAIL); g.locator('#institutional-password').fill(PW); g.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); g.get_by_role('button', name='Sign in with MFA').click()
        expect(g.locator('#workspace')).to_be_visible(timeout=25000); g.locator('#action').select_option('incidents'); g.get_by_role('button', name=re.compile('Run|Submit|Go|Perform', re.I)).first.click(); g.wait_for_timeout(1500)
        check('Governance workspace opens and runs an authorized operation', 'platform_forbidden' not in g.locator('#output').inner_text() and 'Unauthorized' not in g.locator('#output').inner_text())
        shot(g, 'a08-governance.png')
        # 6. recovery: owner-run recovery ends the session, the old password stops working, MFA stays mandatory
        owner('reset-limits')  # harness only: the per-account limit (10 per 15 min) is covered by unit tests; this run makes more than 10 sign-ins
        rev = owner('revision', acc)['revision']; rec = owner('recover', acc, rev)
        page.get_by_role('button', name='Refresh all').click(); expect(page.locator('#status')).to_contain_text('session has ended', timeout=15000)
        check('recovery ended the live administrator session', True)
        page.get_by_role('button', name='Sign out').click() if page.get_by_role('button', name='Sign out').is_visible() else None
        page.get_by_role('button', name='Sign in', exact=True).click(); page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW); page.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); page.get_by_role('button', name='Sign in with MFA').click()
        expect(page.locator('#status')).to_contain_text("We couldn't sign you in", timeout=15000); check('old password no longer works after recovery', not page.locator('#workspace').is_visible())
        PW2 = 'synthetic-owner-pass-2'
        page.get_by_role('button', name='Activate account').click(); page.get_by_label('Activation code').fill(rec['secret']); page.locator('#activation-password').fill(PW2); page.locator('#activation-password2').fill(PW2)
        page.get_by_role('button', name='Set password').click(); expect(page.locator('#tab-mfa')).to_be_visible(timeout=15000)
        page.get_by_role('button', name='Sign in', exact=True).click(); page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW2); page.get_by_label('Authenticator code', exact=True).fill('000000'); page.get_by_role('button', name='Sign in with MFA').click()
        expect(page.locator('#status')).to_contain_text("We couldn't sign you in", timeout=15000); check('recovered password alone is not enough: authenticator code still required', not page.locator('#workspace').is_visible())
        page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW2); page.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); page.get_by_role('button', name='Sign in with MFA').click()
        expect(page.locator('#console-nav')).to_be_visible(timeout=25000); page.locator('#console-nav').get_by_role('button', name='Approvals', exact=True).click(); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); check('after recovery the same authenticator signs in and the console opens (authority already on)', True)
        shot(page, 'a09-after-recovery.png')
        check('no page errors', not errors)
        br.close()
finally:
    srv.terminate()
print('RESULT', sum(1 for _, ok in results if ok), 'of', len(results), 'checks passed in', bname)
