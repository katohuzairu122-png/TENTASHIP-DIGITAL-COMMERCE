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
def admin_go(page, target):
    page.locator('#admin-nav').wait_for(state='visible', timeout=25000)
    if page.locator('#admin-menu').is_visible(): page.locator('#admin-menu').click()
    link = page.locator('#admin-nav [data-admin-target=%s]' % target)
    if not link.is_visible():  # sub-pages open from their group's main link
        link.locator('xpath=..').locator('a').first.click()
        if page.locator('#admin-menu').is_visible(): page.locator('#admin-menu').click()
    link.click()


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
        page.get_by_role('button', name='Turn on named authority').click(); admin_go(page, 'review-centre'); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending', timeout=25000)
        check('Control Console opens for the named operator', page.locator('#workspace').is_visible())
        shot(page, 'a06-console.png')
        page.reload(); expect(page.locator('#workspace')).to_be_visible(timeout=25000); check('a reload keeps the administrator signed in', not page.locator('#access-panel').is_visible())
        admin_go(page, 'system-controls'); page.get_by_role('button', name='Sign out of this session').click(); expect(page.locator('#access-panel')).to_be_visible(timeout=15000)
        page.reload(); page.wait_for_timeout(1500); check('sign out survives a reload', page.locator('#access-panel').is_visible() and not page.locator('#workspace').is_visible())
        check('legacy access stays hidden after named authority is on', not page.locator('#legacy-access').is_visible())
        s, d = api('/api/v1/institutional/status'); check('public status reports named authority on, legacy off', s == 200 and d == {'named_authority': True, 'legacy_access_available': False})
        # 4. merchant separation and first-business approval
        s, m = api('/api/v1/auth/login', 'POST', world['merchant']); mt = m['access_token']
        check('merchant session cannot use institutional or platform routes', api('/api/v1/platform/controls', token=mt)[0] == 401 and api('/api/v1/institutional/authority/activate', 'POST', {}, mt)[0] == 401)
        s, r = api('/api/v1/businesses/' + world['businesses']['alpha'] + '/pcom/publication/reviews', 'POST', {'kind': 'first_business', 'request_key': 'a' * 32}, mt); check('merchant submits first business for review', s in (200, 201))
        page.locator('#institutional-email').fill(EMAIL); page.locator('#institutional-password').fill(PW); page.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); page.get_by_role('button', name='Sign in with MFA').click()
        admin_go(page,'review-centre'); expect(page.locator('#review-centre')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Pending 1', timeout=25000)
        page.get_by_role('button', name='Review business — Alpha Coffee House').click(); expect(page.locator('#review-detail')).to_contain_text('First business publication', timeout=20000)
        page.locator('#review-detail').get_by_label('Decision reason').fill('Synthetic acceptance approval'); page.locator('#review-detail').get_by_role('button', name='Approve', exact=True).click()
        expect(page.locator('#review-detail')).to_have_text('', timeout=25000); expect(page.locator('#status')).to_have_text('Business approved. An in-app decision notice has been recorded. The merchant can submit the first menu for review.', timeout=25000); check('approval shows a clear confirmation message', True); page.reload(); expect(page.locator('#workspace')).to_be_visible(timeout=25000); expect(page.locator('#review-counts')).to_contain_text('Approved 1', timeout=25000)
        check('named administrator approved the first business publication', True)
        shot(page, 'a07-approved.png')
        notice_path='/api/v1/businesses/'+world['businesses']['alpha']+'/pcom/notices'
        ns, nn=api(notice_path,token=mt)
        check('approval generates one unread first-business notification for the merchant', ns==200 and nn['unread']==1 and nn['items'][0]['kind']=='first_business' and nn['items'][0]['outcome']=='approved')
        merchant_ctx=br.new_context(viewport={'width':390,'height':844}); merchant=merchant_ctx.new_page()
        merchant.on('pageerror',lambda e:errors.append(str(e)));merchant.goto(base+'/merchant/personal')
        merchant.locator('#email').fill(world['merchant']['email']);merchant.locator('#password').fill(world['merchant']['password'])
        merchant.locator('#login button[type=submit]').click()
        expect(merchant.locator('#account-notices')).to_contain_text('Your business has been approved.', timeout=25000)
        merchant.locator('#account-notices .notice-item').filter(has_text='Alpha Coffee House').click()
        expect(merchant.locator('.stored-notices')).to_contain_text('Submit your first menu for approval before going live.', timeout=25000)
        merchant.locator('.stored-notices').get_by_role('button',name='Mark as read').click()
        expect(merchant.locator('.stored-notices')).to_have_count(0,timeout=25000)
        check('merchant received and read approval; review history remains',api(notice_path,token=mt)[1]['unread']==0)
        merchant_ctx.close()
        # 5. Governance workspace with the same named identity
        g = ctx.new_page(); g.on('dialog', lambda d: d.accept()); g.on('pageerror', lambda e: errors.append(str(e))); g.goto(base + '/platform/governance')
        expect(g.locator('#workspace')).to_be_visible(timeout=25000); check('governance opens with the same sign-in', not g.locator('#access-panel').is_visible())
        g.locator('#clear').click(); expect(g.locator('#access-panel')).to_be_visible(timeout=15000)
        check('governance legacy access hidden', not g.locator('#legacy-access').is_visible())
        g.locator('#institutional-email').fill(EMAIL); g.locator('#institutional-password').fill('wrong-password-xx'); g.get_by_label('Authenticator code', exact=True).fill('123456'); g.get_by_role('button', name='Sign in with MFA').click()
        expect(g.locator('#status')).to_contain_text("We couldn't sign you in", timeout=15000); check('governance shows the same plain-language error', 'invalid_credentials' not in g.locator('#status').inner_text())
        g.locator('#institutional-email').fill(EMAIL); g.locator('#institutional-password').fill(PW); g.get_by_label('Authenticator code', exact=True).fill(code_for(seed)); g.get_by_role('button', name='Sign in with MFA').click()
        expect(g.locator('#workspace')).to_be_visible(timeout=25000); g.locator('#admin-nav [data-page=incidents]').click(); expect(g.locator('#gov-incidents')).to_be_visible(); expect(g.locator('#status')).to_have_text('Updated', timeout=20000)
        check('Governance workspace opens and runs an authorized operation', g.locator('#gov-incident-list').is_visible())
        shot(g, 'a08-governance.png')
        # 6. recovery: owner-run recovery ends the session, the old password stops working, MFA stays mandatory
        owner('reset-limits')  # harness only: the per-account limit (10 per 15 min) is covered by unit tests; this run makes more than 10 sign-ins
        rev = owner('revision', acc)['revision']; rec = owner('recover', acc, rev)
        page.evaluate("""() => {window.scrollTo(0,0); const start=new Event('touchstart',{bubbles:true}); Object.defineProperty(start,'touches',{value:[{clientX:100,clientY:100}]}); document.body.dispatchEvent(start); const end=new Event('touchend',{bubbles:true}); Object.defineProperty(end,'changedTouches',{value:[{clientX:100,clientY:240}]}); document.body.dispatchEvent(end);}"""); expect(page.locator('#status')).to_contain_text('session has ended', timeout=15000)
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
        expect(page.locator('#review-centre')).to_be_visible(timeout=25000); check('after recovery the same authenticator signs in and the console opens (authority already on)', True)
        shot(page, 'a09-after-recovery.png')
        check('no page errors', not errors)
        br.close()
finally:
    srv.terminate()
print('RESULT', sum(1 for _, ok in results if ok), 'of', len(results), 'checks passed in', bname)
