import json,tempfile,threading,urllib.request,urllib.error,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('test@example.test','password-12345','local')['id'];b=i.create_business(u,'Shop')['id'];c=Catalogue(cfg.database);k=c.create(u,b,{'name':'Shop'})['id'];e=c.entry(u,b,k,{'name':'Shirt','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']});s=Orders(cfg);auth=i.login('test@example.test','password-12345','local')['access_token'];secret=secrets.token_hex(32);server=make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet);t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin='http://127.0.0.1:'+str(server.server_port);url='/api/v1/public/commerce/store/'+k+'/orders';p={'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}],'request_token':secret};checks=[]
    def check(label,path,status=200,data=None,token=None,method=None,contains=None):
        h={};
        if token:h['Authorization']='Bearer '+token
        if data is not None:h['Content-Type']='application/json'
        r=urllib.request.Request(origin+path,data=json.dumps(data).encode() if data is not None else None,headers=h,method=method)
        try:res=urllib.request.urlopen(r,timeout=5)
        except urllib.error.HTTPError as ex:res=ex
        with res:code=res.code;raw=res.read().decode()
        assert code==status,(label,code,raw);assert contains is None or contains in raw;checks.append(label);print('PASS',label);return json.loads(raw) if raw.startswith('{') else raw
    try:
        check('enable ordering','/api/v1/businesses/'+b+'/catalogues/'+k+'/ordering',200,{'enabled':True},auth,'PUT');o=check('submit order',url,201,p);m='/api/v1/businesses/'+b+'/orders/'+o['id'];f=m+'/finance';g='/api/v1/public/orders/'+o['id']+'/finance';d={'action':'offline_receipt','amount_minor':2000,'currency':'KWD','request_key':secrets.token_hex(32)}
        check('merchant finance page','/merchant/finance',contains='No funds move');check('guest finance page','/track-finance',contains='Order finance records');check('finance script','/assets/finance.js',contains='getRandomValues');check('merchant auth',f,401);check('guest private key',g,404);check('guest initial balance',g,token=secret,contains='"declared_received_minor": 0');check('preacceptance tender refused',f,409,d,auth);check('select fulfilment',f,200,{'action':'fulfilment','mode':'collection','expected_revision':0},auth);check('accept order',m+'/transition',200,{'state':'accepted','expected_revision':1},auth);check('declare tender',f,200,d,auth,contains='"declared_received_minor": 2000');check('exact retry',f,200,d,auth,contains='"declared_received_minor": 2000');check('overpayment refused',f,409,{**d,'request_key':secrets.token_hex(32)},auth);check('guest receipt',g,token=secret,contains='offline_tender_declaration_not_tax_invoice');check('guest write denied',g,405,d,secret);check('live charge refused',f,400,{'action':'online_charge'},auth)
        for state,rev in [('in_progress',2),('ready',3),('fulfilled',4)]:check('transition '+state,m+'/transition',200,{'state':state,'expected_revision':rev},auth)
        check('refund declaration',f,200,{'action':'offline_refund','amount_minor':500,'currency':'KWD','request_key':secrets.token_hex(32)},auth,contains='"net_declared_minor": 1500');check('excess refund refused',f,409,{'action':'offline_refund','amount_minor':1501,'currency':'KWD','request_key':secrets.token_hex(32)},auth);print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
    finally:server.shutdown();t.join();server.server_close()
