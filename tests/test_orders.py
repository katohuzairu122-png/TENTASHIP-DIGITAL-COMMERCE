try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import unittest,json,io,secrets,sqlite3,shutil
from concurrent.futures import ThreadPoolExecutor
from wsgiref.util import setup_testing_defaults
import test_commerce as base
from tcdc.app import create_app
from tcdc.orders import Orders
from tcdc.identity import Identity,Fault
from tcdc.inventory import Inventory
from tcdc.qr import QR
from tcdc.db import connect,migrate,MIGRATIONS

class OrderTests(unittest.TestCase):
    setUp=base.CommerceTests.setUp
    replace=base.CommerceTests.replace
    publish=base.CommerceTests.publish
    line=base.CommerceTests.line
    def setup_orders(self):
        self.s=Orders(self.cfg); self.ident=Identity(self.cfg.database); self.branch=self.ident.create_branch(self.u,self.b,'Main','UTC')['id']; self.s.settings(self.u,self.b,self.k,{'enabled':True}); self.secret=secrets.token_hex(32)
    def payload(self,secret=None,n=1): return {'request_token':secret or self.secret,'version':1,'lines':[self.line(n=n)]}
    def submit(self,n=1,secret=None,kind='store',key=None): return self.s.submit(kind,key or self.k,self.payload(secret,n),'test')[0]
    def transition(self,o,state,rev=1,branch=None):
        d={'state':state,'expected_revision':rev}
        if branch is not None:d['branch_id']=branch
        return self.s.merchant(self.u,self.b,o,d)
    def fail(self,status,fn,*args):
        with self.assertRaises(Fault) as ctx:fn(*args)
        self.assertEqual(ctx.exception.status,status)
    def stock(self,n=5,schedule=None): return Inventory(self.cfg.database).create(self.u,self.b,self.branch,{'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'blue','on_hand':n,'schedule':schedule})['item_id']
    def test_opt_in_default(self):
        self.s=Orders(self.cfg); self.secret=secrets.token_hex(32); self.fail(409,self.submit);self.assertFalse(self.s.settings(self.u,self.b,self.k)['enabled'])
    def test_submit_idempotency(self):
        self.setup_orders();o=self.submit();self.assertEqual(o['state'],'submitted');self.assertFalse(o['payment_taken']);self.assertEqual(o['estimate']['totals'][0]['amount_minor'],14000);self.assertEqual(self.submit()['id'],o['id']);self.fail(409,self.submit,2);self.assertEqual(len(self.s.merchant(self.u,self.b)['items']),1)
    def test_tracking_and_cancellation(self):
        self.setup_orders();o=self.submit();self.fail(404,self.s.guest,o['id'],secrets.token_hex(32));self.assertNotIn('request_hash',self.s.guest(o['id'],self.secret));self.assertEqual(self.s.guest(o['id'],self.secret,True,{'expected_revision':1})['state'],'cancelled');self.fail(409,self.transition,o['id'],'accepted',2)
    def test_transition_sequence(self):
        self.setup_orders();o=self.submit();self.fail(409,self.transition,o['id'],'fulfilled'); self.transition(o['id'],'accepted');self.fail(409,self.transition,o['id'],'in_progress');self.fail(409,self.s.guest,o['id'],self.secret,True,{'expected_revision':2});self.transition(o['id'],'in_progress',2);self.transition(o['id'],'ready',3);final=self.transition(o['id'],'fulfilled',4);self.assertEqual([x['state'] for x in final['history']],['submitted','accepted','in_progress','ready','fulfilled'])
    def test_stock_deducted_only_at_acceptance(self):
        self.setup_orders();i=self.stock();o=self.submit(3);inv=Inventory(self.cfg.database);self.assertEqual(inv.read(self.u,self.b,self.branch,i)['on_hand'],5);self.fail(409,self.transition,o['id'],'accepted');self.transition(o['id'],'accepted',1,self.branch);self.assertEqual(inv.read(self.u,self.b,self.branch,i)['on_hand'],2);self.fail(409,self.transition,o['id'],'accepted',1,self.branch);self.assertEqual(inv.read(self.u,self.b,self.branch,i)['on_hand'],2)
    def test_concurrent_no_oversell(self):
        self.setup_orders();i=self.stock();a=self.submit(3);b=self.submit(3,secrets.token_hex(32));
        def attempt(o):
            try:self.transition(o['id'],'accepted',1,self.branch);return 200
            except Fault as e:return e.status
        with ThreadPoolExecutor(max_workers=2) as pool:self.assertEqual(sorted(pool.map(attempt,[a,b])),[200,409]);self.assertEqual(Inventory(self.cfg.database).read(self.u,self.b,self.branch,i)['on_hand'],2)
    def test_reservations_respected(self):
        self.setup_orders();i=self.stock();Inventory(self.cfg.database).reserve(self.u,self.b,self.branch,i,{'request_key':'hold','quantity':4});o=self.submit(2);self.fail(409,self.transition,o['id'],'accepted',1,self.branch)
    def test_closed_schedule(self):
        self.setup_orders();self.stock(schedule=[]);o=self.submit();self.fail(409,self.transition,o['id'],'accepted',1,self.branch)
    def test_qr_branch_locked(self):
        self.setup_orders();q=QR(self.cfg.database).create(self.u,self.b,{'catalogue_id':self.k,'kind':'table','branch_id':self.branch,'label':'Table 1'})['id'];o=self.submit(kind='q',key=q);self.assertEqual(o['branch_id'],self.branch);self.assertIn('Table 1',o['context_label']);other=self.ident.create_branch(self.u,self.b,'Other','UTC')['id'];self.fail(409,self.transition,o['id'],'accepted',1,other)
    def test_qr_scope(self):
        self.setup_orders();q=QR(self.cfg.database).create(self.u,self.b,{'catalogue_id':self.k,'kind':'product','target_id':self.other,'label':'Bag'})['id'];self.fail(404,self.submit,1,None,'q',q)
    def test_stale_publication(self):
        self.setup_orders();self.replace(self.e,{**self.detail,'description':'Changed'});self.publish();self.fail(409,self.submit)
    def test_mixed_currency(self):
        self.setup_orders();d=self.payload();d['lines'].append(self.line(self.other,None));self.fail(409,self.s.submit,'store',self.k,d,'test')
    def test_tenant_staff(self):
        self.setup_orders();o=self.submit();v=self.ident.register('other@test.example','password-12345','other')['id'];b=self.ident.create_business(v,'Other')['id'];self.fail(404,self.s.merchant,v,b,o['id']);self.ident.grant(self.u,self.b,v,'staff',self.branch);self.fail(403,self.s.merchant,v,self.b);self.fail(403,self.s.settings,v,self.b,self.k,{'enabled':False})
    def test_withdraw_and_retry(self):
        self.setup_orders();o=self.submit();self.cat.withdraw(self.u,self.b,self.k);self.assertEqual(self.submit()['id'],o['id']);self.fail(404,self.submit,1,secrets.token_hex(32));self.fail(409,self.transition,o['id'],'accepted')
    def test_immutable_events(self):
        self.setup_orders();self.submit();
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM commerce_order_events')
    def test_http_routes(self):
        self.setup_orders();login=self.ident.login('owner@example.test','password-12345','local')['access_token'];
        def req(path,method='GET',data=None,token=None):
            e={};setup_testing_defaults(e);e.update(PATH_INFO=path,REQUEST_METHOD=method,REMOTE_ADDR='test');
            if token:e['HTTP_AUTHORIZATION']='Bearer '+token
            if data is not None:
                raw=json.dumps(data).encode();e.update(CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)));e['wsgi.input']=io.BytesIO(raw)
            out=[];raw=b''.join(create_app(self.cfg)(e,lambda s,h:out.append(s))).decode();return int(out[0].split()[0]),raw
        self.assertIn('Submit order request',req('/commerce/store/'+self.k)[1]);url='/api/v1/public/commerce/store/'+self.k+'/orders';code,raw=req(url,'POST',self.payload());self.assertEqual(code,201);o=json.loads(raw)['id'];track='/api/v1/public/orders/'+o;self.assertEqual(req(track)[0],404);self.assertEqual(req(track,token=self.secret)[0],200);self.assertEqual(req('/api/v1/businesses/'+self.b+'/orders',token=login)[0],200);self.assertEqual(req('/api/v1/businesses/'+self.b+'/orders/'+o+'/transition','POST',{'state':'accepted','expected_revision':1},login)[0],200)
    def test_upgrade_from_batch09(self):
        p=self.cfg.root/'previous';p.mkdir();[shutil.copy(f,p) for f in sorted(MIGRATIONS.glob('000[1-7]*'))];db=self.cfg.root/'old.sqlite';migrate(db,p);u=Identity(db).register('old@test.example','password-12345','test')['id'];migrate(db);
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT id FROM users').fetchone()[0],u)
