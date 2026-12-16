"""Real loopback HTTP only, synthetic commercial data."""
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
from tcdc.inventory import Inventory
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@example.test','password-12345','local')['id'];b=i.create_business(u,'Synthetic shop')['id'];branch=i.create_branch(u,b,'Main','UTC')['id'];c=Catalogue(cfg.database);k=c.create(u,b,{'name':'Shop'})['id'];e=c.entry(u,b,k,{'name':'Sample','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']});Orders(cfg).settings(u,b,k,{'enabled':True});s=Requests(cfg);s.settings(u,b,k,{'kind':'product','enabled':True});s.settings(u,b,k,{'kind':'quote','enabled':True});Inventory(cfg.database).create(u,b,branch,{'catalogue_id':k,'entry_id':e,'on_hand':10});auth=i.login('owner@example.test','password-12345','local')['access_token'];secret=secrets.token_hex(32);reqkey=secrets.token_hex(32);quote_key=secrets.token_hex(32);checks=[]
    with make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin=f'http://127.0.0.1:{server.server_port}'
        def check(label,path,code=200,key=None,data=None,verify=lambda x:True):
            headers={'Authorization':'Bearer '+key} if key else {};raw=None
            if data is not None:headers['Content-Type']='application/json';raw=json.dumps(data).encode()
            req=urllib.request.Request(origin+path,headers=headers,method='GET' if data is None else 'POST',data=raw)
            try:r=urllib.request.urlopen(req,timeout=5)
            except urllib.error.HTTPError as ex:r=ex
            with r:
                raw=r.read();assert r.code==code,(label,r.code,raw);assert r.headers['Cache-Control']=='no-store';out=json.loads(raw) if raw.startswith(b'{') else raw;assert verify(out),(label,out)
            checks.append(label);print('PASS',label);return out
        try:
            pub='/api/v1/public/commerce/store/'+k;merchant='/api/v1/businesses/'+b
            check('transaction workspace','/transactions',verify=lambda x:b'Authorize displayed estimate' in x);check('transaction script','/assets/transactions.js',verify=lambda x:b'preview' in x)
            line={'entry_id':e,'variant_sku':None,'quantity':1};o=check('submit order',pub+'/orders',201,data={'request_token':secret,'version':1,'lines':[line]});guest='/api/v1/public/orders/'+o['id'];m=merchant+'/orders/'+o['id'];amend={'expected_revision':1,'version':1,'lines':[dict(line,quantity=2)]}
            check('amend wrong key',guest+'/amend',404,reqkey,amend);check('amend order',guest+'/amend',key=secret,data=amend,verify=lambda x:x['revision']==2 and x['estimate']['lines'][0]['quantity']==2);check('stale amendment',guest+'/amend',409,secret,amend);check('accept order',m+'/transition',key=auth,data={'state':'accepted','branch_id':branch,'expected_revision':2});d={'expected_revision':3,'reason':'Synthetic cancellation'};check('unauthorized compensation',m+'/compensate',401,data=d);check('cancel accepted order',m+'/compensate',key=auth,data=d,verify=lambda x:x['state']=='cancelled');check('duplicate cancellation rejected',m+'/compensate',409,auth,d);check('reconcile external amounts',m+'/reconcile',key=auth,data={'currency':'KWD','external_received_minor':0,'external_refunded_minor':0},verify=lambda x:x['matches_declarations'] and not x['provider_verified']);
            r=check('reserve product',pub+'/requests',201,data={'request_token':reqkey,'version':1,'kind':'product','branch_id':branch,'details':{**line,'quantity':2}});rm=merchant+'/commercial-requests/'+r['id'];rp='/api/v1/public/requests/'+r['id']+'/conversion';check('confirm hold',rm,key=auth,data={'action':'confirm','expected_revision':1,'ttl_seconds':600});check('conversion without consent',rm+'/convert',409,auth,{'expected_revision':2});v=check('preview conversion',rp,key=reqkey,verify=lambda x:x['status']=='preview');check('wrong price consent',rp,409,reqkey,{'expected_revision':2,'amount_minor':1,'currency':'KWD'});total=v['estimate']['totals'][0];check('authorize exact price',rp,key=reqkey,data={'expected_revision':2,'amount_minor':total['amount_minor'],'currency':total['currency']},verify=lambda x:x['status']=='authorized');o=check('convert reservation',rm+'/convert',key=auth,data={'expected_revision':2},verify=lambda x:x['state']=='accepted');check('converted tracking',rp,key=reqkey,verify=lambda x:x['order_id']==o['id']);check('order tracking with reservation key','/api/v1/public/orders/'+o['id'],key=reqkey,verify=lambda x:x['state']=='accepted')
            q=check('submit quotation',pub+'/requests',201,data={'request_token':quote_key,'version':1,'kind':'quote','branch_id':branch,'details':{'entry_id':e,'quantity':10,'requirements':'Synthetic quote'}});qm=merchant+'/commercial-requests/'+q['id'];qp='/api/v1/public/requests/'+q['id'];check('merchant offer',qm,key=auth,data={'action':'offer','expected_revision':1,'offer':{'amount_minor':10000,'currency':'KWD','terms':'Collection','expires_at':now()+3600}});check('guest counteroffer',qp+'/counteroffer',key=quote_key,data={'expected_revision':2,'amount_minor':9000,'currency':'KWD','terms':'Collection tomorrow'},verify=lambda x:x['state']=='submitted' and x['offer'] is None);check('superseded offer cannot be accepted',qp,409,quote_key,{'action':'accept','expected_revision':3})
        finally:server.shutdown();t.join()
    print(f'{len(checks)} HTTP checks passed')
