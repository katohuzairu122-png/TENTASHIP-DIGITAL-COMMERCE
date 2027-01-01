import json, os, pathlib, time
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path(__file__).resolve().parents[1]/'tcdc/static'
state={'role':'operator','controls':False,'rev':1,'mutations':[],'stale':True}
businesses=[dict(id='b1',name='Synthetic Bakery',governance_state='normal',licence_status='free',revision=1),dict(id='b2',name='Synthetic Salon',governance_state='normal',licence_status='free',revision=1)]
trust=[dict(id=b['id'],name=b['name'],live=False,governance_state='normal',verification='unverified',verification_revision=0,open_reports=0,open_cases=0) for b in businesses]
def handler(route):
    req=route.request
    path=req.url.split('admin.example.test',1)[-1].split('?')[0]
    if req.method=='GET' and path.startswith('/api/'):state['reads']=state.get('reads',0)+1
    if path.startswith('/platform/governance'): return route.fulfill(status=200,content_type='text/html',body=(root/'governance.html').read_text())
    if path.startswith('/platform'): return route.fulfill(status=200,content_type='text/html',body=(root/'platform.html').read_text())
    if path.startswith('/assets/'):
        f=root/path.rsplit('/',1)[-1]
        if f.exists(): return route.fulfill(status=200,content_type='text/javascript' if f.suffix=='.js' else 'text/css',body=f.read_text())
    def send(data,status=200): return route.fulfill(status=status,content_type='application/json',body=json.dumps(data))
    if path=='/api/v1/institutional/status': return send({'legacy_access_available':False})
    if path=='/api/v1/institutional/login':
        state['role']='auditor' if 'auditor' in (req.post_data or '') else 'operator'
        return send({'access_token':'tcdc_inst_synthetic'})
    if path=='/api/v1/institutional/session':return send({'role':state['role'],'platform_authority':True,'permissions':['overview.read','incidents.read','privacy.read','policies.read','audit.read']+(['incidents.write','privacy.write','policies.write','policy_review.write'] if state['role']=='operator' else []),'label':'Synthetic admin','email':'operator@example.test'})
    if path=='/api/v1/institutional/logout':return send({})
    if path=='/api/v1/institutional/owner/administrators':return send({'roles':{'auditor':['overview.read']},'items':[dict(id='a'*32,email='operator@example.test',label='Synthetic owner',role='operator',founding_owner=True,state='pending_mfa',factor_state='confirmed',live_sessions=1,revision=1)]+[dict(id=str(i)*32,email=f'delegate{i}@example.test',label=f'Delegate {i}',role='auditor',founding_owner=False,state='pending_mfa',factor_state='confirmed',live_sessions=1,revision=1) for i in range(1,8)],'session_expires_at':time.time()+500}) if state['role']=='operator' else send({'error':'platform_forbidden'},403)
    if path.endswith('/administrators/change') and req.post_data_json['action']=='profile':return send({'id':'a'*32,'revision':2})
    key=path.removeprefix('/api/v1/platform/')
    if req.method!='GET':
        if key=='controls':
            if state['stale']:state['stale']=False;return send({'error':'stale_revision'},409)
            state['mutations'].append(key);state['controls']=req.post_data_json['orders_paused'];state['rev']+=1;return send({})
        if key=='announcements':state['mutations'].append(key);return send({})
        return send({'error':'not_found'},404)
    data={'overview':{'actor':{'role':state['role']}},'controls':{'revision':state['rev'],'orders_paused':state['controls'],'requests_paused':False},'businesses':{'items':businesses},'incidents':{'items':[]},'audit':{'items':[{'seq':1,'action':'verification.verified','target':'b1','actor':'synthetic-admin','reason':'Synthetic check','created_at':1700000000}]},'audit-page/0':{'items':[],'next_cursor':0,'has_more':False},'privacy-cases':{'items':[]},'policy-drafts':{'items':[]},'publication-reviews':{'counts':{'pending':1,'approved':0,'corrections':0},'items':[{'id':'r1','business_name':'Synthetic Bakery','kind':'first_business','status':'pending','revision':1}]},'publication-reviews/r1':{'id':'r1','business_name':'Synthetic Bakery','kind':'first_business','status':'pending','revision':1,'profile_changed':True,'snapshot':{'business_name':'Synthetic Bakery','activity':'products'},'snapshot_sha256':'synthetic-hash','events':[]},'trust-overview':{'counts':dict(businesses=2,published=0,pending_reviews=1,suspended=0,verified=0,open_reports=0,unresolved_disputes=0,escalated_disputes=0,open_incidents=0),'health':[{'label':'Database','status':'ok','evidence':'Synthetic fixture'}]},'trust-businesses':{'items':trust},'reports':{'items':[]},'disputes':{'items':[]},'announcements':{'items':[]},'promotions':{'live':0,'live_limit':5,'promotions':[]},'promotion-media':{'media':[],'limit':80}}
    if key in data:return send(data[key])
    return send({'error':'not_found'},404)
with sync_playwright() as pw:
    b=pw.chromium.launch(**({'executable_path': os.environ['CHROMIUM_PATH'], 'args': ['--no-sandbox']} if os.getenv('CHROMIUM_PATH') else {}))
    p=b.new_page(viewport={'width':390,'height':844})
    errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',handler)
    p.goto('https://admin.example.test/platform')
    expect(p.locator('#workspace')).to_be_hidden()
    def login(email):
        p.locator('#institutional-email').fill(email);p.locator('#institutional-password').fill('synthetic-password');p.locator('#institutional-code').fill('123456')
        p.get_by_role('button',name='Sign in with MFA').click()
        expect(p.locator('#status')).to_have_text('Updated')
        expect(p.locator('#admin-nav')).to_be_visible()
        expect(p.locator('#access-panel')).to_be_hidden()
    def go(target):
        if p.locator('#admin-menu').is_visible():p.locator('#admin-menu').click()
        link=p.locator('#admin-nav a[data-admin-target='+target+']')
        if not link.is_visible():
            link.locator('xpath=..').locator('a').first.click()
            if p.locator('#admin-menu').is_visible():p.locator('#admin-menu').click()
        link.click()
        if p.locator('#admin-menu').is_visible():expect(p.locator('#admin-menu-list')).to_be_hidden()
    login('operator@example.test')
    # Inspect the actual CSS on the real brand SVG. The header does not animate.
    result=p.evaluate("""() => {const source=document.querySelector('.tcdc-brand-mark');const box=document.createElement('div');box.className='tcdc-loader';const copy=source.cloneNode(true);box.append(copy);document.body.append(box);const names=[getComputedStyle(copy.querySelector('circle[r="17"]')).animationName,getComputedStyle(copy.querySelector('g[fill="'+ '#33EDC7' +'"] > path')).animationName,getComputedStyle(copy.querySelector('g[fill="none"] path')).animationName,getComputedStyle(source.querySelector('circle[r="17"]')).animationName];box.remove();return names;}""")
    assert result==['tcdc-orbit','none','none','none'],result
    expect(p.locator('#admin-menu')).to_be_visible();expect(p.locator('#admin-menu-list')).to_be_hidden()
    p.locator('#admin-menu').click();expect(p.locator('#admin-menu-list')).to_be_visible()
    assert p.locator('#admin-nav a[data-admin-target=promotion-panel]').get_attribute('hidden') is None
    expect(p.locator('#admin-nav a[data-admin-target=media-library]')).to_be_visible()
    assert p.locator('#admin-nav a[data-admin-target=owner-administration]').get_attribute('hidden') is None
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    p.keyboard.press('Escape');p.locator('#admin-nav a[data-admin-target=trust-centre]').press('Escape');expect(p.locator('#admin-menu-list')).to_be_hidden()
    expect(p.locator('#trust-centre')).to_be_visible()
    expect(p.locator('.admin-top-switch a[href="/platform/governance"]')).to_be_visible()
    expect(p.locator('.admin-top-switch .tcdc-brand-environment')).to_be_visible()
    assert p.get_by_role('button',name='Refresh all').count()==0
    expect(p.locator('#business-governance')).to_be_hidden()
    go('owner-administration')
    expect(p.locator('#owner-count')).to_contain_text('8 / 1,000')
    p.locator('#owner-search').fill('Delegate 7');expect(p.locator('#owner-admin-list .admin-record:visible')).to_have_count(1)
    expect(p.locator('#owner-admin-list .admin-record:visible')).to_contain_text('Delegate 7')
    go('profile-centre')
    expect(p.locator('#profile-edit')).to_be_visible()
    expect(p.locator('#profile-label')).to_have_text('Synthetic admin')
    go('business-governance')
    assert p.url.endswith('/platform/businesses')
    p.go_back();expect(p.locator('#profile-centre')).to_be_visible();p.go_forward()
    expect(p.locator('#business-governance')).to_be_visible()
    expect(p.locator('#trust-centre')).to_be_hidden()
    # Navigating between already-loaded workspaces must not perform fresh network reads.
    reads=state.get('reads',0); timing=[]
    for target in ('review-centre','trust-centre','business-governance'):
        started=time.perf_counter();go(target);expect(p.locator('#'+target)).to_be_visible()
        timing.append(round((time.perf_counter()-started)*1000,1))
    assert state.get('reads',0)==reads,'workspace navigation unexpectedly made API calls'
    print('Synthetic admin click-to-visible (ms; includes Playwright overhead):',timing,flush=True)
    p.locator('#business-search').fill('salon')
    expect(p.locator('#businesses article')).to_have_count(2)
    expect(p.locator('#businesses article').filter(has_text='Synthetic Bakery')).to_be_hidden()
    expect(p.locator('#businesses article').filter(has_text='Synthetic Salon')).to_be_visible()
    p.locator('#business-search').fill('missing')
    expect(p.locator('#business-empty')).to_be_visible()
    go('trust-centre')
    p.locator('#module-tiles a[data-admin-target=review-centre]').click()
    expect(p.locator('#review-centre')).to_be_visible()
    expect(p.locator('#trust-centre')).to_be_hidden()
    p.get_by_role('button',name='Review business — Synthetic Bakery').click()
    expect(p.locator('#review-detail')).to_contain_text('business details changed')
    expect(p.locator('#review-detail').get_by_role('button',name='Approve',exact=True)).to_be_disabled()
    expect(p.locator('#review-detail').get_by_role('button',name='Return for corrections')).to_be_enabled()
    go('audit-centre')
    expect(p.locator('#audit')).to_contain_text('Business verification badge granted')
    expect(p.locator('#audit')).to_contain_text('Synthetic Bakery')
    assert p.locator('#audit details').get_attribute('open') is None
    go('business-verification')
    p.once('dialog',lambda d:d.dismiss())
    p.get_by_role('button',name='Verify business').first.click()
    expect(p.locator('#status')).to_have_text('Cancelled. No changes made.')
    assert not state['mutations']
    go('system-controls')
    p.locator('#orders').check();p.locator('#controlreason').fill('Synthetic test')
    p.get_by_role('button',name='Save controls').click()
    expect(p.locator('#status')).to_contain_text('Refresh and try again')
    assert not state['mutations']
    p.get_by_role('button',name='Save controls').click()
    expect(p.locator('#status')).to_have_text('Updated')
    assert state['mutations']==['controls'] and state['controls']
    expect(p.locator('#system-controls')).to_be_visible()
    go('announcements-centre')
    p.locator('#an-title').fill('Synthetic title');p.locator('#an-body').fill('Synthetic message')
    p.get_by_role('button',name='Preview announcement').click()
    expect(p.locator('#an-preview')).to_be_visible()
    expect(p.locator('#logout')).to_be_hidden()
    go('system-controls')
    p.get_by_role('button', name='Sign out of this session').click()
    expect(p.locator('#admin-nav')).to_be_hidden();expect(p.locator('#workspace')).to_be_hidden()
    expect(p.locator('#an-title')).to_have_value('');expect(p.locator('#an-preview')).to_be_hidden()
    p.goto('https://admin.example.test/platform/settings')
    login('auditor@example.test')
    expect(p.locator('#system-controls')).to_be_visible()
    expect(p.locator('#admin-nav a[data-admin-target=promotion-panel]')).to_be_hidden()
    expect(p.locator('#media-library')).to_be_hidden()
    expect(p.locator('#admin-nav a[data-admin-target=owner-administration]')).to_be_hidden()
    go('system-controls')
    expect(p.locator('#orders')).to_be_disabled()
    expect(p.get_by_role('button',name='Save controls')).to_be_disabled()
    p.set_viewport_size({'width':1280,'height':800})
    expect(p.locator('#admin-menu')).to_be_hidden();expect(p.locator('#admin-menu-list')).to_be_visible()
    go('trust-centre')
    expect(p.locator('#trust-centre')).to_be_visible()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    p.goto('https://admin.example.test/platform/governance/privacy')
    p.locator('#institutional-email').fill('auditor@example.test');p.locator('#institutional-password').fill('synthetic-password');p.locator('#institutional-code').fill('123456');p.get_by_role('button',name='Sign in with MFA').click()
    expect(p.locator('#gov-privacy')).to_be_visible();expect(p.locator('#gov-privacy-list')).to_contain_text('No records found')
    p.locator('#admin-nav [data-page=policies]').click();expect(p.locator('#gov-policies')).to_be_visible();expect(p.locator('#gov-draft')).to_be_hidden()
    p.locator('#admin-nav [data-page=audit]').click();expect(p.locator('#gov-audit-list')).to_contain_text('No records found');p.go_back();expect(p.locator('#gov-policies')).to_be_visible()
    p.locator('#clear').click();expect(p.locator('#workspace')).to_be_hidden()
    assert not errors,errors
    b.close()
print('PASS: desktop/mobile navigation and tiles, search, cancellation, stale/success controls, logout draft cleanup, auditor restrictions and no uncaught page errors')
