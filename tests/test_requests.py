try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import unittest,secrets,sqlite3,shutil,json,io
from concurrent.futures import ThreadPoolExecutor
from wsgiref.util import setup_testing_defaults
import test_commerce as base
from tcdc.requests import Requests
from tcdc.identity import Identity,Fault,now
from tcdc.inventory import Inventory
from tcdc.qr import QR
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.app import create_app

class RequestTests(unittest.TestCase):
    replace=base.CommerceTests.replace; publish=base.CommerceTests.publish
    def setUp(self):
        base.CommerceTests.setUp(self); self.i=Identity(self.cfg.database); self.branch=self.i.create_branch(self.u,self.b,'Main','UTC')['id']; self.s=Requests(self.cfg); self.secret=secrets.token_hex(32);self.inv=Inventory(self.cfg.database)
    def enable(self,k):return self.s.settings(self.u,self.b,self.k,{'kind':k,'enabled':True})
    def p(self,kind='product',details=None,secret=None):return {'request_token':secret or self.secret,'version':1,'kind':kind,'branch_id':self.branch,'details':details or {'entry_id':self.e,'variant_sku':'blue','quantity':2}}
    def submit(self,d=None,kind='store',key=None):return self.s.submit(kind,key or self.k,d or self.p(),'local')[0]
    def action(self,r,a,rev=1,**kw):return self.s.merchant(self.u,self.b,r['id'],{'action':a,'expected_revision':rev,**kw})
    def fail(self,status,fn,*args,**kw):
        with self.assertRaises(Fault) as ctx:fn(*args,**kw)
        self.assertEqual(ctx.exception.status,status)
    def stock(self,n=4):return self.inv.create(self.u,self.b,self.branch,{'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'blue','on_hand':n})['item_id']
    def book(self,k='appointment'):
        self.enable(k); r=self.s.resources(self.u,self.b,{'catalogue_id':self.k,'branch_id':self.branch,'kind':k,'label':'Resource '+k}); start=now()+3600;return self.p(k,{'resource_id':r['id'],'starts_at':start,'ends_at':start+3600})
    def quote(self):self.enable('quote');return self.submit(self.p('quote',{'entry_id':self.e,'quantity':12,'requirements':'Custom order'}))
    def offer(self,r,rev=1,**kw):return self.action(r,'offer',rev,offer={'amount_minor':120000,'currency':'KWD','terms':'Collection only','expires_at':now()+3600,**kw})
    def test_default_off(self):self.fail(409,self.submit);self.assertEqual(self.s.discover('store',self.k)['modes'],[])
    def test_idempotency(self):self.enable('product');r=self.submit();self.assertEqual(self.submit()['id'],r['id']);self.fail(409,self.submit,self.p(details={'entry_id':self.e,'variant_sku':'blue','quantity':3})); self.assertNotIn('request_hash',r)
    def test_guest_tracking_cancel(self):self.enable('product');r=self.submit();self.fail(404,self.s.guest,r['id'],secrets.token_hex(32));self.assertEqual(self.s.guest(r['id'],self.secret,{'action':'cancel','expected_revision':1})['state'],'cancelled');self.fail(409,self.action,r,'confirm',2,ttl_seconds=600)
    def test_hold_and_release(self):
        self.enable('product');i=self.stock();r=self.submit();self.assertEqual(self.inv.read(self.u,self.b,self.branch,i)['available'],4);r=self.action(r,'confirm',ttl_seconds=600);self.assertEqual(r['hold']['state'],'held');self.assertEqual(self.inv.read(self.u,self.b,self.branch,i)['available'],2);self.assertEqual(self.inv.read(self.u,self.b,self.branch,i)['on_hand'],4);r=self.action(r,'cancel',2);self.assertEqual(r['hold']['state'],'released');self.assertEqual(self.inv.read(self.u,self.b,self.branch,i)['available'],4)
    def test_untracked_product(self):self.enable('product');r=self.submit();self.fail(409,self.action,r,'confirm',ttl_seconds=600)
    def test_concurrent_holds(self):
        self.enable('product');self.stock(3);a=self.submit();b=self.submit(self.p(secret=secrets.token_hex(32)))
        def accept(r):
            try:self.action(r,'confirm',ttl_seconds=600);return 200
            except Fault as e:return e.status
        with ThreadPoolExecutor(2) as p:self.assertEqual(sorted(p.map(accept,[a,b])),[200,409])
    def test_booking_types(self):
        for k in ('appointment','table','room'):
            d=self.book(k);d['request_token']=secrets.token_hex(32);r=self.submit(d);self.assertEqual(self.action(r,'confirm')['state'],'confirmed')
    def test_booking_overlap_and_release(self):
        d=self.book();a=self.submit(d);b=self.submit({**d,'request_token':secrets.token_hex(32)})
        def accept(r):
            try:self.action(r,'confirm');return 200
            except Fault as e:return e.status
        with ThreadPoolExecutor(2) as p:self.assertEqual(sorted(p.map(accept,[a,b])),[200,409])
        a,b=sorted([self.s.merchant(self.u,self.b,x['id']) for x in (a,b)],key=lambda r:r['state']);self.assertEqual(a['state'],'confirmed');self.action(a,'cancel',2);self.assertEqual(self.action(b,'confirm')['state'],'confirmed')
    def test_booking_validation(self):
        d=self.book();self.fail(400,self.submit,{**d,'details':{**d['details'],'starts_at':now()-10}});self.fail(400,self.submit,{**d,'details':{**d['details'],'ends_at':d['details']['starts_at']}})
    def test_quote_revision_and_accept(self):
        r=self.quote();self.offer(r);r=self.offer(r,2,amount_minor=100000);self.fail(409,self.s.guest,r['id'],self.secret,{'action':'accept','expected_revision':2});r=self.s.guest(r['id'],self.secret,{'action':'accept','expected_revision':3});self.assertEqual(r['state'],'accepted');self.assertEqual(r['offer']['amount_minor'],100000);self.assertFalse(r['payment_taken'])
    def test_quote_expiry(self):
        from unittest.mock import patch
        r=self.quote();r=self.offer(r);t=r['offer']['expires_at'];
        with patch('tcdc.requests.now',return_value=t):self.fail(409,self.s.guest,r['id'],self.secret,{'action':'accept','expected_revision':2})
    def test_tenant_staff(self):
        self.enable('product');r=self.submit();v=self.i.register('other@test.example','password-12345','other')['id'];b=self.i.create_business(v,'Other')['id'];self.fail(404,self.s.merchant,v,b,r['id']);self.i.grant(self.u,self.b,v,'staff',self.branch);self.fail(403,self.s.merchant,v,self.b);self.fail(403,self.s.settings,v,self.b,self.k,{'kind':'product','enabled':False})
    def test_qr_and_branch_scope(self):
        self.enable('product');q=QR(self.cfg.database).create(self.u,self.b,{'catalogue_id':self.k,'kind':'product','target_id':self.other,'label':'Bag'})['id'];self.fail(404,self.submit,self.p(),'q',q);q=QR(self.cfg.database).create(self.u,self.b,{'catalogue_id':self.k,'kind':'table','branch_id':self.branch,'label':'T1'})['id'];other=self.i.create_branch(self.u,self.b,'Other','UTC')['id'];self.fail(409,self.submit,{**self.p(),'branch_id':other},'q',q)
    def test_stale_and_disabled(self):
        self.enable('product');r=self.submit();self.s.settings(self.u,self.b,self.k,{'kind':'product','enabled':False});self.fail(409,self.action,r,'confirm',ttl_seconds=600);self.enable('product');self.replace(self.e,{**self.detail,'description':'Changed'});self.publish();self.fail(409,self.submit,self.p(secret=secrets.token_hex(32)));self.fail(409,self.action,r,'confirm',ttl_seconds=600)
    def test_immutable_history(self):
        self.enable('product');self.submit();
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM commercial_request_events')
    def test_upgrade(self):
        p=self.cfg.root/'previous';p.mkdir();[shutil.copy(f,p) for f in sorted(MIGRATIONS.glob('000[1-8]*'))];db=self.cfg.root/'old.sqlite';migrate(db,p);u=Identity(db).register('old@test.example','password-12345','local')['id'];migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT id FROM users').fetchone()[0],u)
    def test_http(self):
        self.enable('product');url='/api/v1/public/commerce/store/'+self.k+'/requests';code,_,raw=base.CommerceTests.request(self,url);self.assertEqual(code,200);self.assertIn('product',json.loads(raw)['modes']);code,_,raw=base.CommerceTests.request(self,url,'POST',self.p());self.assertEqual(code,201);rid=json.loads(raw)['id'];self.assertEqual(base.CommerceTests.request(self,'/api/v1/public/requests/'+rid)[0],404)
