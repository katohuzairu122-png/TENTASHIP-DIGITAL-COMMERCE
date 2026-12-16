import json,tempfile,threading,urllib.request,urllib.error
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
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@sample.test','password-12345','test')['id'];b=i.create_business(u,'Synthetic')['id'];token=i.login('owner@sample.test','password-12345','test')['access_token'];p=Platform(cfg);op=p.provision('Operator','operator',60)['access_token'];aud=p.provision('Auditor','auditor',60)['access_token'];checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,body=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if body is not None:headers['Content-Type']='application/json';raw=json.dumps(body).encode()
            req=urllib.request.Request(origin+path,headers=headers,method='GET' if body is None else 'POST',data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as e:r=e
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label);print('PASS',label)
        try:
            base='/api/v1/businesses/'+b;policy='/api/v1/platform/policy-drafts';body={'locale':'ar','region':'KW','currency':'KWD','expected_revision':0};draft={'kind':'privacy','region':'GLOBAL','content':'Unapproved synthetic draft','expected_revision':0}
            check('merchant shell','/merchant',verify=lambda s:'data-view="regional"' in s);check('merchant JS','/assets/merchant.js',verify=lambda s:'/data-inventory' in s);check('English labels','/api/v1/global/locales/en');check('Arabic RTL','/api/v1/global/locales/ar',verify=lambda s:json.loads(s)['direction']=='rtl');check('French labels','/api/v1/global/locales/fr');check('unsupported locale','/api/v1/global/locales/xx',400);check('anonymous preferences denied',base+'/regional',401);check('default preferences',base+'/regional',key=token,verify=lambda s:json.loads(s)['revision']==0);check('save preferences',base+'/regional',key=token,body=body);check('stale revision',base+'/regional',409,token,body);check('read saved preferences',base+'/regional',key=token,verify=lambda s:json.loads(s)['locale']=='ar');check('data inventory',base+'/data-inventory',key=token,verify=lambda s:json.loads(s)['deletion_enabled'] is False);check('merchant policy access denied',policy,401,token);check('auditor cannot create',policy,403,aud,draft);check('operator draft creation',policy,key=op,body=draft,verify=lambda s:json.loads(s)['status']=='draft_only');check('auditor reads drafts',policy,key=aud,verify=lambda s:json.loads(s)['legal_review'] is False);print(f'{len(checks)}/{len(checks)} HTTP checks passed')
        finally:server.shutdown();t.join()
