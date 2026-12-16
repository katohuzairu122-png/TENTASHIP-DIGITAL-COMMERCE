"""Real loopback HTTP checks, with synthetic fixtures only."""
import json,tempfile,threading,urllib.request,urllib.error
from pathlib import Path
from wsgiref.simple_server import make_server,WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.qr import QR
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass
with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp)); migrate(cfg.database); i=Identity(cfg.database); u=i.register('test@example.test','password-12345','local')['id']; b=i.create_business(u,'Test merchant')['id']; c=Catalogue(cfg.database); k=c.create(u,b,{'name':'Demo shop'})['id']; e=c.entry(u,b,k,{'name':'Shirt','kind':'product'})['id']; other=c.entry(u,b,k,{'name':'Bag','kind':'product'})['id']; Products(cfg.database).replace(u,b,k,e,{'expected_revision':c.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':15000,'discount_minor':14000,'bulk':[{'min_quantity':5,'unit_amount_minor':12000}]}}}); c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']}); qsvc=QR(cfg.database); q=qsvc.create(u,b,{'catalogue_id':k,'kind':'product','target_id':e,'label':'Shirt'})['id']; server=make_server('127.0.0.1',0,create_app(cfg),handler_class=Quiet); t=threading.Thread(target=server.serve_forever,daemon=True); t.start(); origin='http://127.0.0.1:'+str(server.server_port); api='/api/v1/public/commerce/store/'+k+'/quote'; qr='/api/v1/public/commerce/q/'+q+'/quote'; payload={'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':5}]}; checks=[]
    def check(label,path,status=200,data=None,contains=None,absent=None):
        r=urllib.request.Request(origin+path,data=json.dumps(data).encode() if data is not None else None,headers={'Content-Type':'application/json'} if data is not None else {})
        try: res=urllib.request.urlopen(r,timeout=5)
        except urllib.error.HTTPError as ex: res=ex
        with res: code=res.code; raw=res.read().decode()
        assert code==status,(label,code,raw); assert contains is None or contains in raw; assert absent is None or absent not in raw; checks.append(label); print('PASS',label)
    try:
        check('original storefront link','/store/'+k,contains='/commerce/store/'+k); check('guest page','/commerce/store/'+k,contains='Your guest basket'); check('script asset','/assets/commerce.js',contains='sessionStorage'); check('QR storefront link','/q/'+q,contains='/commerce/q/'+q); check('QR scope','/commerce/q/'+q,contains='Shirt',absent='Bag'); check('bulk estimate',api,data=payload,contains='60000'); check('QR estimate',qr,data=payload,contains='estimate_only'); check('QR out-of-scope',qr,404,{'version':1,'lines':[{'entry_id':other,'variant_sku':None,'quantity':1}]}); check('invalid quantity',api,400,{'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':0}]}); check('method denied',api,405); c.update(u,b,k,{'name':'New name'}); c.publish(u,b,k,{'expected_revision':c.detail(u,b,k)['revision']}); check('stale publication',api,409,payload); qsvc.change(u,b,q,{'status':'disabled','expected_revision':1}); check('disabled QR',qr,404,payload); c.withdraw(u,b,k); check('withdrawn catalogue',api,404,payload); print(f'{len(checks)}/{len(checks)} real HTTP checks passed')
    finally: server.shutdown(); t.join(); server.server_close()
