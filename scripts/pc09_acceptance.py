"""Synthetic local transactional HTTP acceptance; no production capacity claims."""
import json, tempfile, threading, time, secrets, statistics
from pathlib import Path
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from socketserver import ThreadingMixIn
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from wsgiref.simple_server import make_server, WSGIServer, WSGIRequestHandler
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate,connect
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.inventory import Inventory
from tcdc.platform import Platform
from tcdc.qr import QR

class Threaded(ThreadingMixIn, WSGIServer):
    daemon_threads=True
    request_queue_size=32
class Quiet(WSGIRequestHandler):
    def log_message(self,*args): pass

def summarize(label, results):
    lat=sorted(x[2] for x in results)
    print('METRIC',json.dumps({'scenario':label,'requests':len(lat),'clients':8,'statuses':dict(Counter(x[0] for x in results)),'p50_ms':round(statistics.median(lat),2),'p95_ms':round(lat[(95*len(lat)+99)//100-1],2),'max_ms':round(lat[-1],2)}))

with tempfile.TemporaryDirectory() as tmp:
    cfg=Config('test',Path(tmp));migrate(cfg.database);i=Identity(cfg.database);u=i.register('owner@example.test','password-12345','owner')['id'];b=i.create_business(u,'Synthetic café')['id'];token=i.login('owner@example.test','password-12345','owner')['access_token'];branch=i.create_branch(u,b,'Main','UTC')['id'];v=i.register('other@example.test','password-12345','other')['id'];other_b=i.create_business(v,'Other')['id'];other=i.login('other@example.test','password-12345','other')['access_token'];staff=i.register('staff@example.test','password-12345','staff')['id'];i.grant(u,b,staff,'staff',branch);staff_token=i.login('staff@example.test','password-12345','staff')['access_token'];p=Platform(cfg);operator=p.provision('Operator','operator',30)['access_token'];auditor=p.provision('Auditor','auditor',30)['access_token'];cat=Catalogue(cfg.database);k=cat.create(u,b,{'name':'Test catalogue','industry':'restaurant'})['id'];e=cat.entry(u,b,k,{'name':'Coffee <script>alert(1)</script>','kind':'product'})['id'];Products(cfg.database).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});Orders(cfg).settings(u,b,k,{'enabled':True});inv=Inventory(cfg.database);item=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':12})['item_id'];q=QR(cfg.database).create(u,b,{'catalogue_id':k,'kind':'table','branch_id':branch,'label':'Table 1'})['id']
    with make_server('127.0.0.1',0,create_app(cfg),server_class=Threaded,handler_class=Quiet) as srv:
        th=threading.Thread(target=srv.serve_forever,daemon=True);th.start();origin=f'http://127.0.0.1:{srv.server_port}'
        def call(path,key=None,data=None,raw=None,method=None):
            headers={'Authorization':'Bearer '+key} if key else {}
            if data is not None:raw=json.dumps(data).encode()
            if raw is not None:headers['Content-Type']='application/json'
            req=Request(origin+path,headers=headers,data=raw,method=method or ('POST' if raw is not None else 'GET'));start=time.perf_counter()
            try:r=urlopen(req,timeout=15)
            except HTTPError as ex:r=ex
            with r:
                result=r.read();assert r.headers['Cache-Control']=='no-store' and r.headers['X-Content-Type-Options']=='nosniff' and r.headers['X-Frame-Options']=='DENY'; payload=json.loads(result) if 'application/json' in r.headers['Content-Type'] else result.decode(); return r.code,payload,(time.perf_counter()-start)*1000
        try:
            public='/api/v1/public/commerce/q/'+q+'/orders'; private='/api/v1/businesses/'+b+'/orders'; keys=[secrets.token_hex(32) for _ in range(24)]
            with ThreadPoolExecutor(8) as pool:
                submitted=list(pool.map(lambda secret:call(public,data={'request_token':secret,'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':1}]}),keys))
            assert all(x[0]==201 for x in submitted),[(x[0],x[1]) for x in submitted if x[0]!=201];summarize('concurrent guest order submission',submitted);ids=[x[1]['id'] for x in submitted];assert len(set(ids))==24
            with ThreadPoolExecutor(8) as pool:
                accepted=list(pool.map(lambda o:call(private+'/'+o+'/transition',token,{'state':'accepted','expected_revision':1}),ids))
            assert Counter(x[0] for x in accepted)=={200:12,409:12};assert all(x[1]['error']=='insufficient_stock' for x in accepted if x[0]==409);summarize('competing order acceptance',accepted);assert inv.read(u,b,branch,item)['on_hand']==0
            with connect(cfg.database) as c:
                assert c.execute("SELECT COUNT(*) FROM commerce_orders WHERE state='accepted'").fetchone()[0]==12
                assert c.execute('SELECT COUNT(*) FROM order_allocation_receipts').fetchone()[0]==12
                assert c.execute('SELECT COUNT(*) FROM order_finance_events').fetchone()[0]==0
            print('PASS 12 accepted, 12 insufficient-stock conflicts, zero remaining stock, 12 allocation receipts, no financial events')
            with ThreadPoolExecutor(8) as pool:
                reads=list(pool.map(lambda _:call('/api/v1/public/catalogues/'+k),range(64)))
            assert all(x[0]==200 for x in reads);summarize('published catalogue reads',reads)
            good=ids[0]; checks=[('anonymous merchant inbox',call(private),401),('other tenant inbox',call(private,other),404),('branch staff restricted',call(private,staff_token),403),('foreign order',call('/api/v1/businesses/'+other_b+'/orders/'+good,other),404),('guest wrong key',call('/api/v1/public/orders/'+good,secrets.token_hex(32)),404),('guest correct key',call('/api/v1/public/orders/'+good,keys[0]),200),('merchant cannot administer',call('/api/v1/platform/overview',token),401),('operator overview',call('/api/v1/platform/overview',operator),200),('auditor write denied',call('/api/v1/platform/controls',auditor,{'pause_orders':True,'pause_requests':False,'expected_revision':0,'reason':'Synthetic'}),403),('duplicate JSON rejected',call('/api/v1/auth/register',raw=b'{"email":"one@example.test","email":"two@example.test","password":"password-12345"}'),400),('nonfinite JSON rejected',call('/api/v1/auth/register',raw=b'{"extra":1e999}'),400),('unknown route',call('/api/v1/nonexistent'),404),('unsupported method',call('/merchant',method='DELETE'),405)]
            for label,r,status in checks:
                assert r[0]==status,(label,r[0],r[1]);print('PASS',label)
            for path in ('/store/'+k,'/q/'+q,'/commerce/q/'+q):
                r=call(path);assert r[0]==200 and '&lt;script&gt;' in r[1] and '<script>alert(1)</script>' not in r[1];print('PASS escaped product markup',path.split('/')[1])
            print('PASS',len(checks)+3,'adversarial HTTP checks; 112 benchmark requests')
        finally:srv.shutdown();th.join()
