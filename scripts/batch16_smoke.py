import json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.licensing import Licensing
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp)); migrate(cfg.database); i=Identity(cfg.database); u=i.register('owner@test.example','password-12345','test')['id']; b=i.create_business(u,'Test shop')['id']; token=i.login('owner@test.example','password-12345','test')['access_token']; v=i.register('other@test.example','password-12345','test')['id']; foreign=i.login('other@test.example','password-12345','test')['access_token']; l=Licensing(cfg.database); path='/api/v1/businesses/'+b; checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,p,code=200,auth=None,method='GET',data=None,verify=lambda raw:True):
            headers={'Authorization':'Bearer '+auth} if auth else {};raw=None
            if data is not None:headers['Content-Type']='application/json';raw=json.dumps(data).encode()
            req=urllib.request.Request(origin+p,headers=headers,method=method,data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label); print('PASS',label);return raw
        try:
            check('merchant navigation','/merchant',verify=lambda s:'data-view="licence"' in s);check('merchant script','/assets/merchant.js',verify=lambda s:'Commercial licence' in s)
            check('anonymous denied',path+'/licence',401);check('foreign denied',path+'/licence',404,foreign);check('merchant cannot issue',path+'/licence',405,token,'POST',{'plan':'enterprise'});check('unassigned local',path+'/licence',auth=token,verify=lambda s:json.loads(s)['effective_status']=='unassigned_local');l.change(b,'issue',0,'test operator','synthetic','starter',30)
            check('active no billing',path+'/licence',auth=token,verify=lambda s:json.loads(s)['effective_status']=='active' and not json.loads(s)['billing_live']);check('create branch',path+'/branches',201,token,'POST',{'name':'Main','timezone':'UTC'});check('branch quota',path+'/branches',409,token,'POST',{'name':'Second','timezone':'UTC'},lambda s:json.loads(s)['error']=='licence_quota_exceeded');check('create catalogue',path+'/catalogues',201,token,'POST',{'name':'First'});check('industry catalogue',path+'/industry-packages',201,token,'POST',{'name':'Second','package_id':'fashion','package_version':1});check('catalogue quota',path+'/catalogues',409,token,'POST',{'name':'Third'},lambda s:json.loads(s)['error']=='licence_quota_exceeded');l.change(b,'suspend',1,'test operator','synthetic');check('suspended status',path+'/licence',auth=token,verify=lambda s:json.loads(s)['effective_status']=='suspended');check('suspended write blocked',path+'/catalogues',409,token,'POST',{'name':'Third'},lambda s:json.loads(s)['error']=='licence_inactive');check('existing catalogues accessible',path+'/catalogues',auth=token,verify=lambda s:len(json.loads(s)['items'])==2);print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
        finally:server.shutdown();t.join()
