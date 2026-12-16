import json,tempfile,threading,urllib.request,urllib.error,secrets
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity,now
from tcdc.catalogue import Catalogue
from tcdc.inventory import Inventory
class Quiet(WSGIRequestHandler):
    def log_message(self,*args):pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('test@example.test','password-12345','local')['id'];b=i.create_business(u,'Shop')['id'];branch=i.create_branch(u,b,'Main','UTC')['id'];c=Catalogue(cfg.database);k=c.create(u,b,{'name':'Shop'})['id'];e=c.entry(u,b,k,{'name':'Shirt','kind':'product'})['id'];c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']});Inventory(cfg.database).create(u,b,branch,{'catalogue_id':k,'entry_id':e,'on_hand':5});auth=i.login('test@example.test','password-12345','local')['access_token'];server=make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet);t=threading.Thread(target=server.serve_forever,daemon=True);t.start();origin='http://127.0.0.1:'+str(server.server_port);url='/api/v1/public/commerce/store/'+k+'/requests';m='/api/v1/businesses/'+b;settings=m+'/catalogues/'+k+'/request-modes';inbox=m+'/commercial-requests';checks=[]
    def check(label,path,status=200,data=None,token=None,method=None,contains=None):
        h={};
        if token:h['Authorization']='Bearer '+token
        if data is not None:h['Content-Type']='application/json'
        r=urllib.request.Request(origin+path,data=json.dumps(data).encode() if data is not None else None,headers=h,method=method)
        try:res=urllib.request.urlopen(r,timeout=5)
        except urllib.error.HTTPError as ex:res=ex
        with res:code=res.code;raw=res.read().decode()
        assert code==status,(label,code,raw);assert contains is None or contains in raw;checks.append(label);print('PASS',label);return json.loads(raw) if raw.startswith('{') else raw
    def p(kind,details):return {'kind':kind,'details':details,'request_token':secrets.token_hex(32),'version':1,'branch_id':branch}
    try:
        d=p('product',{'entry_id':e,'variant_sku':None,'quantity':2});check('default disabled',url,409,d);check('enable product',settings,200,{'kind':'product','enabled':True},auth,'PUT');check('discovery',url,contains='product');check('guest request form','/requests/store/'+k,contains='New request');check('tracking form','/track-request',contains='Track an existing request');check('guest form script','/assets/requests.js',contains='getRandomValues');r=check('submit product',url,201,d);check('idempotency',url,200,d);track='/api/v1/public/requests/'+r['id'];check('private tracking denied',track,404);check('private tracking',track,token=d['request_token']);check('inbox auth',inbox,401);check('merchant list',inbox,token=auth);check('confirm stock hold',inbox+'/'+r['id'],200,{'action':'confirm','expected_revision':1,'ttl_seconds':600},auth,contains='held');check('release hold',inbox+'/'+r['id'],200,{'action':'cancel','expected_revision':2},auth,contains='released');check('enable appointment',settings,200,{'kind':'appointment','enabled':True},auth,'PUT');res=check('create resource',m+'/booking-resources',201,{'catalogue_id':k,'branch_id':branch,'kind':'appointment','label':'Fitting room'},auth);start=now()+3600;bd={'resource_id':res['id'],'starts_at':start,'ends_at':start+3600};r=check('appointment request',url,201,p('appointment',bd));check('confirm booking',inbox+'/'+r['id'],200,{'action':'confirm','expected_revision':1},auth);r=check('second request',url,201,p('appointment',bd));check('overlap refused',inbox+'/'+r['id'],409,{'action':'confirm','expected_revision':1},auth);check('enable quote',settings,200,{'kind':'quote','enabled':True},auth,'PUT');d=p('quote',{'entry_id':e,'quantity':10,'requirements':'Bulk order'});r=check('quotation request',url,201,d);check('merchant offer',inbox+'/'+r['id'],200,{'action':'offer','expected_revision':1,'offer':{'amount_minor':10000,'currency':'KWD','terms':'Collection','expires_at':now()+3600}},auth);check('guest acceptance','/api/v1/public/requests/'+r['id'],200,{'action':'accept','expected_revision':2},d['request_token'],contains='accepted');print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
    finally:server.shutdown();t.join();server.server_close()
