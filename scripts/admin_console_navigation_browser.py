import json, os, pathlib, time
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path(__file__).resolve().parents[1]/'tcdc/static'
state={'role':'operator','controls':False,'rev':1,'mutations':[],'stale':True}
businesses=[dict(id='b1',name='Synthetic Bakery',governance_state='normal',licence_status='free',revision=1),dict(id='b2',name='Synthetic Salon',governance_state='normal',licence_status='free',revision=1)]
trust=[dict(id=b['id'],name=b['name'],live=False,governance_state='normal',verification='unverified',verification_revision=0,open_reports=0,open_cases=0) for b in businesses]
def handler(route):
    req=route.request
    path=req.url.split('admin.example.test',1)[-1].split('?')[0]
    if path=='/platform': return route.fulfill(status=200,content_type='text/html',body=(root/'platform.html').read_text())
    if path.startswith('/assets/'):
        f=root/path.rsplit('/',1)[-1]
        if f.exists(): return route.fulfill(status=200,content_type='text/javascript' if f.suffix=='.js' else 'text/css',body=f.read_text())
    def send(data,status=200): return route.fulfill(status=status,content_type='application/json',body=json.dumps(data))
    if path=='/api/v1/institutional/status': return send({'legacy_access_available':False})
    if path=='/api/v1/institutional/login':
        state['role']='auditor' if 'auditor' in (req.post_data or '') else 'operator'
        return send({'access_token':'tcdc_inst_synthetic'})
    if path=='/api/v1/institutional/session':return send({'role':state['role'],'platform_authority':True,'permissions':['overview.read']})
    if path=='/api/v1/institutional/logout':return send({})
    if path=='/api/v1/institutional/owner/administrators':return send({'roles':{'auditor':['overview.read']},'items':[],'session_expires_at':time.time()+500})
    key=path.removeprefix('/api/v1/platform/')
    if req.method!='GET':
        if key=='controls':
            if state['stale']:state['stale']=False;return send({'error':'stale_revision'},409)
            state['mutations'].append(key);state['controls']=req.post_data_json['orders_paused'];state['rev']+=1;return send({})
        if key=='announcements':state['mutations'].append(key);return send({})
        return send({'error':'not_found'},404)
    data={'overview':{'actor':{'role':state['role']}},'controls':{'revision':state['rev'],'orders_paused':state['controls'],'requests_paused':False},'businesses':{'items':businesses},'incidents':{'items':[]},'audit':{'items':[]},'publication-reviews':{'counts':{'pending':1,'approved':0,'corrections':0},'items':[]},'trust-overview':{'counts':dict(businesses=2,published=0,pending_reviews=1,suspended=0,verified=0,open_reports=0,unresolved_disputes=0,escalated_disputes=0,open_incidents=0),'health':[{'label':'Database','status':'ok','evidence':'Synthetic fixture'}]},'trust-businesses':{'items':trust},'reports':{'items':[]},'disputes':{'items':[]},'announcements':{'items':[]},'promotions':{'live':0,'live_limit':5,'promotions':[]},'promotion-media':{'media':[],'limit':80}}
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
    login('operator@example.test')
    expect(p.locator('#admin-nav a[data-admin-target=promotion-panel]')).to_be_visible()
    expect(p.locator('#admin-nav a[data-admin-target=owner-administration]')).to_be_visible()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    p.locator('#admin-nav a[data-admin-target=business-governance]').click()
    expect(p.locator('#business-governance')).to_be_visible()
    expect(p.locator('#trust-centre')).to_be_hidden()
    p.locator('#business-search').fill('salon')
    expect(p.locator('#businesses article')).to_have_count(2)
    expect(p.locator('#businesses article').filter(has_text='Synthetic Bakery')).to_be_hidden()
    expect(p.locator('#businesses article').filter(has_text='Synthetic Salon')).to_be_visible()
    p.locator('#business-search').fill('missing')
    expect(p.locator('#business-empty')).to_be_visible()
    p.locator('#admin-nav a[data-admin-target=trust-centre]').click()
    p.locator('#tc-counts a[data-admin-target=review-centre]').click()
    expect(p.locator('#review-centre')).to_be_visible()
    expect(p.locator('#trust-centre')).to_be_hidden()
    p.locator('#admin-nav a[data-admin-target=business-verification]').click()
    p.once('dialog',lambda d:d.dismiss())
    p.get_by_role('button',name='Verify business').first.click()
    expect(p.locator('#status')).to_have_text('Cancelled. No changes made.')
    assert not state['mutations']
    p.locator('#admin-nav a[data-admin-target=system-controls]').click()
    p.locator('#orders').check();p.locator('#controlreason').fill('Synthetic test')
    p.get_by_role('button',name='Save controls').click()
    expect(p.locator('#status')).to_contain_text('Refresh and try again')
    assert not state['mutations']
    p.get_by_role('button',name='Save controls').click()
    expect(p.locator('#status')).to_have_text('Updated')
    assert state['mutations']==['controls'] and state['controls']
    expect(p.locator('#system-controls')).to_be_visible()
    p.locator('#admin-nav a[data-admin-target=announcements-centre]').click()
    p.locator('#an-title').fill('Synthetic title');p.locator('#an-body').fill('Synthetic message')
    p.get_by_role('button',name='Preview announcement').click()
    expect(p.locator('#an-preview')).to_be_visible()
    p.locator('#logout').click()
    expect(p.locator('#admin-nav')).to_be_hidden();expect(p.locator('#workspace')).to_be_hidden()
    expect(p.locator('#an-title')).to_have_value('');expect(p.locator('#an-preview')).to_be_hidden()
    login('auditor@example.test')
    expect(p.locator('#admin-nav a[data-admin-target=promotion-panel]')).to_be_hidden()
    expect(p.locator('#admin-nav a[data-admin-target=owner-administration]')).to_be_hidden()
    p.locator('#admin-nav a[data-admin-target=system-controls]').click()
    expect(p.locator('#orders')).to_be_disabled()
    expect(p.get_by_role('button',name='Save controls')).to_be_disabled()
    p.set_viewport_size({'width':1280,'height':800})
    p.locator('#admin-nav a[data-admin-target=all]').click()
    expect(p.locator('#trust-centre')).to_be_visible()
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors,errors
    b.close()
print('PASS: desktop/mobile navigation and tiles, search, cancellation, stale/success controls, logout draft cleanup, auditor restrictions and no uncaught page errors')
