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
        check('disabled by default',url,409,p);check('enable ordering','/api/v1/businesses/'+b+'/catalogues/'+k+'/ordering',200,{'enabled':True},auth,'PUT');check('guest order control','/commerce/store/'+k,contains='Submit order request');check('merchant inbox page','/merchant/orders',contains='Merchant order inbox');check('tracking page','/track-order',contains='Private tracking key');o=check('submit',url,201,p);assert check('idempotent retry',url,200,p)['id']==o['id'];track='/api/v1/public/orders/'+o['id'];check('tracking denied without key',track,404);check('authorized tracking',track,token=secret,contains='submitted');m='/api/v1/businesses/'+b+'/orders';check('anonymous inbox denied',m,401);check('merchant inbox',m,token=auth,contains=o['id']);check('accept',m+'/'+o['id']+'/transition',200,{'state':'accepted','expected_revision':1},auth);check('accepted tracking',track,token=secret,contains='accepted');check('late cancel refused',track+'/cancel',409,{'expected_revision':2},secret);check('stale transition rejected',m+'/'+o['id']+'/transition',409,{'state':'in_progress','expected_revision':1},auth);print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
    finally:server.shutdown();t.join();server.server_close()
