import json,tempfile,threading,urllib.request,urllib.error,os,sys,subprocess
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.licensing import Licensing
from tcdc.app import create_app
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp)/'test');migrate(cfg.database);i=Identity(cfg.database)
    u=i.register('owner@test.example','password-12345','local')['id'];b=i.create_business(u,'Test shop')['id'];token=i.login('owner@test.example','password-12345','local')['access_token'];i.register('other@test.example','password-12345','local');foreign=i.login('other@test.example','password-12345','local')['access_token'];l=Licensing(cfg.database);path='/api/v1/businesses/'+b;checks=[]
    def cli(*args):
        result=subprocess.run([sys.executable,'-m','tcdc.subscription_cli',*args],env={**os.environ,'TCDC_ENV':'test','TCDC_DATA_DIR':tmp},capture_output=True,text=True,check=True);return json.loads(result.stdout)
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
        def error(value):return lambda s:json.loads(s)['error']==value
        try:
            check('merchant UI','/merchant',verify=lambda s:'data-view="licence"' in s)
            check('subscription UI script','/assets/merchant.js',verify=lambda s:'synthetic only' in s and 'Request inactive deployment' in s)
            check('no anonymous view',path+'/subscription',401)
            check('tenant isolation',path+'/subscription',404,foreign)
            check('no merchant licence grant',path+'/licence',405,token,'POST',{'plan':'enterprise'})
            check('no merchant billing write',path+'/subscription',405,token,'POST',{})
            check('compatibility default',path+'/subscription',auth=token,verify=lambda s:not json.loads(s)['enforcement']['strict'])
            k=json.loads(check('create catalogue',path+'/catalogues',201,token,'POST',{'name':'Test'}))['id'];cat=path+'/catalogues/'+k
            check('entry creation',cat+'/entries',201,token,'POST',{'name':'Item','kind':'product'})
            revision=json.loads(check('read draft',cat,auth=token))['revision'];check('publish',cat+'/publish',200,token,'POST',{'expected_revision':revision})
            assert cli('policy','strict','--revision','0','--operator','local','--reason','synthetic')['strict'];print('PASS strict policy CLI')
            check('strict catalogue block',path+'/catalogues',409,token,'POST',{'name':'Blocked'},error('licence_required'))
            check('strict edit block',cat,409,token,'PATCH',{'name':'Blocked'},error('licence_required'))
            check('public browse preserved','/api/v1/public/catalogues/'+k)
            l.change(b,'issue',0,'local','synthetic','starter',30)
            check('starter deployment denial',path+'/subscription/deployment-drafts',409,token,'POST',{'kind':'white_label','label':'Example','expected_revision':1},error('deployment_not_eligible'))
            l.change(b,'change_plan',1,'local','synthetic','enterprise',deployment_mode='dedicated_requested')
            check('enterprise licence view',path+'/licence',auth=token,verify=lambda s:json.loads(s)['plan']['id']=='enterprise')
            draft={'kind':'dedicated','label':'Example','expected_revision':2}
            r=check('owner draft',path+'/subscription/deployment-drafts',200,token,'POST',draft,lambda s:not json.loads(s)['provisioned'])
            check('draft replay',path+'/subscription/deployment-drafts',200,token,'POST',draft,lambda s:json.loads(s)['id']==json.loads(r)['id'])
            check('foreign draft denied',path+'/subscription/deployment-drafts',404,foreign,'POST',draft)
            x=cli('rehearse',b,'SIM-test','KWD','2500','2000','--revision','2','--operator','local','--reason','synthetic');assert x['difference_minor']==-500 and not x['settlement_verified'];print('PASS synthetic reconciliation CLI')
            check('billing view',path+'/subscription',auth=token,verify=lambda s:json.loads(s)['rehearsals'][0]['difference_minor']==-500 and not json.loads(s)['billing_live'])
            l.change(b,'change_plan',2,'local','synthetic','growth',deployment_mode='shared')
            check('draft stale on downgrade',path+'/subscription',auth=token,verify=lambda s:json.loads(s)['deployment_drafts'][0]['status']=='stale')
            l.change(b,'suspend',3,'local','synthetic')
            check('suspended edit denied',cat,409,token,'PATCH',{'name':'Blocked'},error('licence_inactive'))
            check('withdraw allowed',cat+'/unpublish',200,token,'POST',{})
            print(f'{len(checks)}/{len(checks)} real HTTP checks passed; 2/2 CLI checks passed')
        finally:server.shutdown();t.join()
