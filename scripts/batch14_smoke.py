"""Real loopback HTTP check using synthetic local accounts."""
import json,tempfile,threading,urllib.request,urllib.error,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.qr import QR
from tcdc.orders import Orders
from tcdc.finance import Finance
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as td:
    cfg=Config('test',Path(td));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@test.example','password-12345','test')['id'];b=i.create_business(u,'Test merchant')['id'];cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Catalogue'})['id'];e=cat.entry(u,b,k,{'name':'Shirt','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});q=QR(cfg.database).create(u,b,{'catalogue_id':k,'kind':'business','label':'Entrance'})['id'];o=Orders(cfg);o.settings(u,b,k,{'enabled':True});token=i.login('owner@test.example','password-12345','test')['access_token'];path='/api/v1/businesses/'+b+'/analytics';v=i.register('other@test.example','password-12345','test')['id'];foreign=i.login('other@test.example','password-12345','test')['access_token'];branch=i.create_branch(u,b,'Main','UTC')['id']
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}';checks=[]
        def check(label,p,code=200,auth=None,method='GET',verify=lambda raw:True):
            req=urllib.request.Request(origin+p,headers={'Authorization':'Bearer '+auth} if auth else {},method=method)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:raw=r.read().decode();assert r.code==code,(label,r.code,raw);assert verify(raw),(label,raw)
            checks.append(label);print('PASS',label)
        try:
            check('merchant navigation','/merchant',verify=lambda s:'data-view="analytics"' in s)
            check('analytics script','/assets/merchant.js',verify=lambda s:'Not a visitor conversion rate' in s)
            check('anonymous denied',path,401);check('foreign tenant denied',path,404,foreign);check('invalid period',path+'?days=8',400,token);check('write denied',path,405,token,'POST')
            check('empty report',path,auth=token,verify=lambda s:json.loads(s)['qr']['requests']==0);check('QR page','/q/'+q);check('QR request counted',path+'?days=7',auth=token,verify=lambda s:json.loads(s)['qr']['requests']==1)
            order=o.submit('q',q,{'request_token':secrets.token_hex(32),'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}]},'test')[0];check('order request counted',path,auth=token,verify=lambda s:json.loads(s)['order_cohort']['submitted_orders']==1)
            for rev,state in enumerate(['accepted','in_progress','ready','fulfilled'],1):o.merchant(u,b,order['id'],{'state':state,'expected_revision':rev})
            Finance(cfg).merchant(u,b,order['id'],{'action':'offline_receipt','amount_minor':1000,'currency':'KWD','request_key':secrets.token_hex(32)})
            check('fulfilled and finance distinct',path,auth=token,verify=lambda s:json.loads(s)['fulfilled_order_values'][0]['subtotal_minor']==2000 and json.loads(s)['offline_finance'][0]['net_declared_minor']==1000)
            i.grant(u,b,v,'staff',branch);check('staff denied',path,403,foreign);i.grant(u,b,v,'manager',None);check('manager allowed',path,auth=foreign);i.revoke(u,b,v);check('revocation immediate',path,404,foreign)
            check('90-day response',path+'?days=90',auth=token,verify=lambda s:len(json.loads(s)['qr']['daily'])==90);print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
        finally:server.shutdown();t.join()
