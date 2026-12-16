import json,tempfile,threading,urllib.request,urllib.error,os,sys,subprocess
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.platform import Platform
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp)/'test');migrate(cfg.database);i=Identity(cfg.database);p=Platform(cfg)
    u=i.register('owner@test.example','password-12345','local')['id'];b=i.create_business(u,'Test shop')['id'];token=i.login('owner@test.example','password-12345','local')['access_token'];i.register('other@test.example','password-12345','local');foreign=i.login('other@test.example','password-12345','local')['access_token'];path='/api/v1/businesses/'+b;platform='/api/v1/platform';checks=[];op=p.provision('Operator','operator',60)['access_token'];priv=p.provision('Privacy','auditor',60,'privacy_reviewer')['access_token'];audit=p.provision('Audit','auditor',60,'audit_reviewer')['access_token']
    r=subprocess.run([sys.executable,'-m','tcdc.platform_cli','issue','--label','Incident','--role','auditor','--profile','incident_responder'],env={**os.environ,'TCDC_ENV':'test','TCDC_DATA_DIR':tmp},capture_output=True,text=True,check=True);inc=json.loads(r.stdout)['access_token'];print('PASS delegated credential CLI')
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,p,code=200,auth=None,method='GET',data=None,verify=lambda raw:True):
            headers={'Authorization':'Bearer '+auth} if auth else {};raw=None
            if data is not None:headers['Content-Type']='application/json';raw=json.dumps(data).encode()
            req=urllib.request.Request(origin+p,headers=headers,method=method,data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label);print('PASS',label);return raw
        def err(value):return lambda s:json.loads(s)['error']==value
        try:
            check('governance workspace','/platform/governance',verify=lambda s:'Delegated governance workspace' in s)
            check('governance script','/assets/governance.js',verify=lambda s:'localStorage' not in s)
            check('merchant privacy UI','/merchant',verify=lambda s:'data-view="privacy"' in s)
            check('no anonymous privacy access',path+'/privacy-cases',401)
            check('foreign business rejected',path+'/privacy-cases',404,foreign)
            case=json.loads(check('owner submits case',path+'/privacy-cases',200,token,'POST',{'kind':'erasure'},lambda s:not json.loads(s)['execution_enabled']))['id']
            check('owner case list',path+'/privacy-cases',200,token,verify=lambda s:case in s and 'requested_by' not in s)
            check('merchant denied platform case access',platform+'/privacy-cases',401,token)
            check('wrong delegate denied cases',platform+'/privacy-cases',403,inc)
            check('privacy delegate case list',platform+'/privacy-cases',200,priv)
            check('privacy review',platform+'/privacy-cases/'+case,200,priv,'POST',{'state':'in_review','expected_revision':1,'reason':'Synthetic review'})
            check('stale case close',platform+'/privacy-cases/'+case,409,priv,'POST',{'state':'closed_without_action','expected_revision':1,'reason':'Synthetic'},err('stale_revision'))
            check('close without execution',platform+'/privacy-cases/'+case,200,priv,'POST',{'state':'closed_without_action','expected_revision':2,'reason':'Synthetic'},lambda s:not json.loads(s)['execution_enabled'])
            check('delegate overview forbidden',platform+'/overview',403,inc)
            check('delegate controls forbidden',platform+'/controls',403,inc,'POST',{'reason':'Synthetic'})
            incident=json.loads(check('open incident',platform+'/incidents',200,inc,'POST',{'title':'Synthetic','severity':'high','reason':'Synthetic'}))['id']
            check('ack incident',platform+'/incidents/'+incident+'/updates',200,inc,'POST',{'kind':'acknowledged','expected_revision':1,'reason':'Synthetic'})
            check('mitigation',platform+'/incidents/'+incident+'/updates',200,inc,'POST',{'kind':'mitigation_recorded','expected_revision':2,'reason':'Synthetic'})
            check('incident updates',platform+'/incidents/'+incident+'/updates',200,inc,verify=lambda s:len(json.loads(s)['updates'])==2)
            draft=json.loads(check('operator draft',platform+'/policy-drafts',200,op,'POST',{'kind':'privacy','region':'GLOBAL','content':'Unapproved test policy','expected_revision':0}))
            check('reviewer cannot author draft',platform+'/policy-drafts',403,priv,'POST',{'kind':'privacy'})
            check('review without approval',platform+'/policy-drafts/'+draft['id']+'/reviews',200,priv,'POST',{'disposition':'reviewed_not_approved','content_sha256':draft['content_sha256']},lambda s:not json.loads(s)['activation_enabled'])
            check('audit page',platform+'/audit-page/0',200,audit,verify=lambda s:len(json.loads(s)['sha256'])==64)
            check('audit delegate cannot access incidents',platform+'/incidents',403,audit)
            check('locale registry','/api/v1/global/locales/sw',verify=lambda s:len(json.loads(s)['locales'])==6)
            check('regional save',path+'/regional',200,token,'POST',{'locale':'sw','region':'KE','currency':'USD','expected_revision':0})
            check('ready','/api/v1/ready',verify=lambda s:json.loads(s)['status']=='ready')
            print(f'{len(checks)}/{len(checks)} real HTTP checks passed; 1/1 CLI check passed')
        finally:server.shutdown();t.join()
