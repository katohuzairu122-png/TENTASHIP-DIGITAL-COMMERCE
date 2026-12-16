"""Real loopback HTTP checks for shared industry operations, synthetic data only."""
import json,secrets,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity,now
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.requests import Requests
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@example.test','password-12345','local')['id'];b=i.create_business(u,'Synthetic cafe')['id'];branch=i.create_branch(u,b,'Main','UTC')['id'];c=Catalogue(cfg.database);k=c.create(u,b,{'name':'Cafe','industry':'restaurant'})['id'];e=c.entry(u,b,k,{'name':'Coffee','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']});Orders(cfg).settings(u,b,k,{'enabled':True});s=Requests(cfg);s.settings(u,b,k,{'kind':'table','enabled':True});res=s.resources(u,b,{'catalogue_id':k,'branch_id':branch,'kind':'table','label':'Table 1'})['id'];auth=i.login('owner@example.test','password-12345','local')['access_token'];checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,data=None,method=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if data is not None:headers['Content-Type']='application/json';raw=json.dumps(data).encode()
            req=urllib.request.Request(origin+path,headers=headers,method=method or ('GET' if data is None else 'POST'),data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:
                raw=r.read();assert r.code==code,(label,r.code,raw);assert r.headers['Cache-Control']=='no-store';out=json.loads(raw) if raw.startswith(b'{') else raw;assert verify(out),(label,out)
            checks.append(label);print('PASS',label);return out
        try:
            root='/api/v1/businesses/'+b;pub='/api/v1/public/commerce/store/'+k;q=root+'/catalogues/'+k+'/entries/'+e+'/quantity-rule';book=root+'/booking-resources/'+res+'/booking-rule';barcode=root+'/barcodes/001234567890';queue=root+'/branches/'+branch+'/preparation-queue';line={'entry_id':e,'variant_sku':None,'quantity':2};d={'expected_revision':0,'minimum':2,'multiple':2}
            check('industry workspace','/merchant/operations',verify=lambda x:b'Industry operations' in x);check('workspace JavaScript','/assets/operations.js',verify=lambda x:b'preparation-queue' in x);check('merchant link','/merchant',verify=lambda x:b'/merchant/operations' in x)
            check('unauthenticated rules rejected',q,401);check('default rule',q,key=auth,verify=lambda x:x['revision']==0);check('save quantity rule',q,key=auth,data=d,method='PUT',verify=lambda x:x['revision']==1);check('stale rule rejected',q,409,auth,d,'PUT');check('rule shown on storefront','/commerce/store/'+k,verify=lambda x:b'Minimum 2 units' in x);check('estimate rejects nonpack quantity',pub+'/quote',409,data={'version':1,'lines':[dict(line,quantity=3)]});check('order rejects nonpack quantity',pub+'/orders',409,data={'request_token':secrets.token_hex(32),'version':1,'lines':[dict(line,quantity=3)]});o=check('valid order submitted',pub+'/orders',201,data={'request_token':secrets.token_hex(32),'version':1,'lines':[line]});check('submitted order excluded from preparation',queue,key=auth,verify=lambda x:not x['items']);check('accept order',root+'/orders/'+o['id']+'/transition',key=auth,data={'state':'accepted','expected_revision':1,'branch_id':branch});check('accepted order in preparation queue',queue,key=auth,verify=lambda x:x['items'][0]['lines'][0]['quantity']==2);check('queue write refused',queue,405,key=auth,data={})
            check('map barcode',barcode,key=auth,method='PUT',data={'expected_revision':0,'catalogue_id':k,'entry_id':e,'variant_sku':None});check('lookup preserves zeros',barcode,key=auth,verify=lambda x:x['code']=='001234567890');check('barcode private',barcode,401)
            policy={'expected_revision':0,'min_minutes':30,'max_minutes':120,'windows':[]};check('configure closed booking',book,key=auth,method='PUT',data=policy);start=now()+3600;request={'request_token':secrets.token_hex(32),'version':1,'kind':'table','branch_id':branch,'details':{'resource_id':res,'starts_at':start,'ends_at':start+3600}};check('closed window rejects request',pub+'/requests',409,data=request);check('public rules disclosed',pub+'/requests',verify=lambda x:x['resources'][0]['booking_rule']['windows']==[]);check('open weekly windows',book,key=auth,method='PUT',data={**policy,'expected_revision':1,'windows':[{'day':d,'start_minute':0,'end_minute':1440} for d in range(7)]});r=check('valid booking submitted',pub+'/requests',201,data=request);check('confirm booking',root+'/commercial-requests/'+r['id'],key=auth,data={'action':'confirm','expected_revision':1},verify=lambda x:x['state']=='confirmed');check('public request page policy label','/requests/store/'+k,verify=lambda x:b'booking-rule' in x)
        finally:server.shutdown();t.join()
    print(f'{len(checks)} HTTP checks passed')
