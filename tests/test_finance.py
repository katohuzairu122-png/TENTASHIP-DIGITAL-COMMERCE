try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import unittest,secrets,sqlite3,shutil,json,io
from concurrent.futures import ThreadPoolExecutor
from wsgiref.util import setup_testing_defaults
import test_orders as base
from tcdc.finance import Finance
from tcdc.identity import Identity,Fault
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.app import create_app

class FinanceTests(unittest.TestCase):
    setUp=base.OrderTests.setUp
    replace=base.OrderTests.replace
    publish=base.OrderTests.publish
    line=base.OrderTests.line
    setup_orders=base.OrderTests.setup_orders
    payload=base.OrderTests.payload
    submit=base.OrderTests.submit
    transition=base.OrderTests.transition
    fail=base.OrderTests.fail
    def init(self,accept=True):
        self.setup_orders(); self.f=Finance(self.cfg); self.o=self.submit()['id'];
        if accept:self.transition(self.o,'accepted')
    def event(self,action='offline_receipt',amount=14000,key=None,currency='KWD'):
        return {'action':action,'amount_minor':amount,'request_key':key or secrets.token_hex(32),'currency':currency}
    def record(self,d):return self.f.merchant(self.u,self.b,self.o,d)
    def fulfilled(self):
        for state,rev in [('in_progress',2),('ready',3),('fulfilled',4)]:self.transition(self.o,state,rev)
    def test_default_no_payment(self):
        self.init();v=self.f.guest(self.o,self.secret);self.assertEqual(v['subtotal_minor'],14000);self.assertFalse(v['live_payment_enabled']);self.assertFalse(v['tax_calculated']);self.assertEqual(v['net_declared_minor'],0)
    def test_no_receipt_before_acceptance(self):
        self.init(False);self.fail(409,self.record,self.event())
    def test_partial_and_full_receipts(self):
        self.init();v=self.record(self.event(amount=4000));self.assertEqual(v['unrecorded_subtotal_minor'],10000);v=self.record(self.event(amount=10000));self.assertEqual(v['declared_received_minor'],14000);self.assertEqual(v['unrecorded_subtotal_minor'],0);self.fail(409,self.record,self.event(amount=1))
    def test_idempotency(self):
        self.init();d=self.event(amount=5000);a=self.record(d);b=self.record(d);self.assertEqual(a,b);self.fail(409,self.record,{**d,'amount_minor':1});self.assertEqual(len(b['events']),1)
    def test_concurrent_receipts(self):
        self.init()
        def attempt(_):
            try:self.record(self.event(amount=10000));return 200
            except Fault as ex:return ex.status
        with ThreadPoolExecutor(max_workers=2) as pool:self.assertEqual(sorted(pool.map(attempt,[1,2])),[200,409])
        self.assertEqual(self.f.guest(self.o,self.secret)['declared_received_minor'],10000)
    def test_currency_and_amount_validation(self):
        self.init()
        for amount in (True,0,-1,1.5,'10',10**15):self.fail(400,self.record,self.event(amount=amount))
        self.fail(400,self.record,self.event(currency='USD'));self.fail(400,self.record,{'action':'online_charge'});self.fail(400,self.record,{**self.event(),'card':'bad'})
    def test_refund_limits(self):
        self.init();self.record(self.event());self.fail(409,self.record,self.event('offline_refund',1));self.fulfilled();v=self.record(self.event('offline_refund',5000));self.assertEqual(v['net_declared_minor'],9000);self.fail(409,self.record,self.event('offline_refund',9001));v=self.record(self.event('offline_refund',9000));self.assertEqual(v['net_declared_minor'],0);self.fail(409,self.record,self.event('offline_refund',1));self.fail(409,self.record,self.event(amount=1))
    def test_concurrent_refunds(self):
        self.init();self.record(self.event());self.fulfilled()
        def attempt(_):
            try:self.record(self.event('offline_refund',10000));return 200
            except Fault as ex:return ex.status
        with ThreadPoolExecutor(max_workers=2) as pool:self.assertEqual(sorted(pool.map(attempt,[1,2])),[200,409])
    def test_fulfilment_mode(self):
        self.init(False);v=self.record({'action':'fulfilment','mode':'collection','expected_revision':0});self.assertEqual(v['fulfilment'],{'mode':'collection','revision':1});self.fail(409,self.record,{'action':'fulfilment','mode':'delivery','expected_revision':0});self.transition(self.o,'accepted');self.record({'action':'fulfilment','mode':'delivery','expected_revision':1});self.fulfilled();self.fail(409,self.record,{'action':'fulfilment','mode':'on_premises','expected_revision':2})
    def test_guest_and_cross_tenant(self):
        self.init();self.record(self.event());self.fail(404,self.f.guest,self.o,secrets.token_hex(32));v=self.f.guest(self.o,self.secret);self.assertNotIn('actor_id',v['events'][0]);self.assertNotIn('request_key',v['events'][0]);other=self.ident.register('other@test.example','password-12345','other')['id'];b=self.ident.create_business(other,'Other')['id'];self.fail(404,self.f.merchant,other,b,self.o);self.ident.grant(self.u,self.b,other,'staff',self.branch);self.fail(403,self.f.merchant,other,self.b,self.o)
    def test_immutable_journal(self):
        self.init();self.record(self.event());
        with connect(self.cfg.database) as c:
            for sql in ('DELETE FROM order_finance_events','UPDATE order_finance_events SET amount_minor=1'):
                with self.assertRaises(sqlite3.IntegrityError):c.execute(sql)
    def test_upgrade(self):
        p=self.cfg.root/'prev';p.mkdir();[shutil.copy(f,p) for f in sorted(MIGRATIONS.glob('000[1-9]*'))];db=self.cfg.root/'old.sqlite';migrate(db,p);u=Identity(db).register('old@test.example','password-12345','test')['id'];migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT id FROM users').fetchone()[0],u)
    def test_http(self):
        self.init();auth=self.ident.login('owner@example.test','password-12345','local')['access_token'];m='/api/v1/businesses/'+self.b+'/orders/'+self.o+'/finance';p='/api/v1/public/orders/'+self.o+'/finance'
        def req(url,token=None,data=None):
            e={};setup_testing_defaults(e);e.update(PATH_INFO=url,REQUEST_METHOD='POST' if data else 'GET');
            if token:e['HTTP_AUTHORIZATION']='Bearer '+token
            if data:
                raw=json.dumps(data).encode();e.update(CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)));e['wsgi.input']=io.BytesIO(raw)
            out=[];raw=b''.join(create_app(self.cfg)(e,lambda s,h:out.append(s))).decode();return int(out[0].split()[0]),raw
        self.assertEqual(req(m)[0],401);self.assertEqual(req(p)[0],404);self.assertEqual(req(m,auth,self.event())[0],200);self.assertEqual(req(p,self.secret)[0],200);self.assertEqual(req(p,self.secret,self.event())[0],405);self.assertIn('No funds move',req('/merchant/finance')[1]);self.assertEqual(req('/track-finance')[0],200)
