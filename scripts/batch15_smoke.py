import json, tempfile, threading, urllib.request, urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server, WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp)); migrate(cfg.database); i=Identity(cfg.database); u=i.register('owner@test.example','password-12345','test')['id']; b=i.create_business(u,'Test shop')['id']; token=i.login('owner@test.example','password-12345','test')['access_token']; v=i.register('other@test.example','password-12345','test')['id']; foreign=i.login('other@test.example','password-12345','test')['access_token']; branch=i.create_branch(u,b,'Main','UTC')['id']; path='/api/v1/businesses/'+b+'/industry-packages'; checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True); t.start(); origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,p,code=200,auth=None,method='GET',data=None,verify=lambda raw:True):
            headers={'Authorization':'Bearer '+auth} if auth else {}; raw=None
            if data is not None: headers['Content-Type']='application/json'; raw=json.dumps(data).encode()
            req=urllib.request.Request(origin+p,headers=headers,method=method,data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:raw=r.read().decode(); assert r.code==code,(label,r.code,raw); assert verify(raw),(label,raw)
            checks.append(label); print('PASS',label); return raw
        data={'package_id':'jewellery','package_version':1,'name':'Jewellery draft'}
        try:
            check('merchant navigation','/merchant',verify=lambda s:'data-view="industry"' in s); check('merchant script','/assets/merchant.js',verify=lambda s:'Create private catalogue' in s)
            check('13 packages','/api/v1/industry-packages',verify=lambda s:len(json.loads(s)['items'])==13); check('registry read-only','/api/v1/industry-packages',405,method='POST'); check('anonymous write denied',path,401,method='POST',data=data); check('foreign tenant denied',path,404,foreign,'POST',data); check('stale version denied',path,409,token,'POST',{**data,'package_version':2})
            k=json.loads(check('owner creates draft',path,201,token,'POST',data))['id']; cat='/api/v1/businesses/'+b+'/catalogues/'+k
            check('private seeded draft',cat,auth=token,verify=lambda s:json.loads(s)['draft']['storefront']['template']=='editorial' and len(json.loads(s)['draft']['groups'])==4); check('draft public blocked','/api/v1/public/catalogues/'+k,404); check('empty publication blocked',cat+'/publish',409,token,'POST',{'expected_revision':1}); check('order mode off',cat+'/ordering',auth=token,verify=lambda s:json.loads(s)['enabled'] is False)
            i.grant(u,b,v,'staff',branch); check('staff denied',path,403,foreign,'POST',data); i.grant(u,b,v,'manager',None); check('manager allowed',path,201,foreign,'POST',data); i.revoke(u,b,v); check('revoked manager denied',path,404,foreign,'POST',data)
            print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
        finally:server.shutdown();t.join()
