try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import secrets,unittest,sqlite3
from concurrent.futures import ThreadPoolExecutor
import test_pcom_b04 as base
from tcdc.pcom_checkout import Checkout
from tcdc.orders import Orders
from tcdc.finance import Finance
from tcdc.transactions import Transactions
from tcdc.db import connect
from tcdc.identity import Fault

class CheckoutTests(unittest.TestCase):
    setUp=base.StorefrontTests.setUp
    seed=base.StorefrontTests.seed
    configure=base.StorefrontTests.configure
    review=base.StorefrontTests.review
    publish=base.StorefrontTests.publish
    fail=base.StorefrontTests.fail
    http=base.StorefrontTests.http
    def ready(self):
        self.configure();self.review();self.publish();self.svc=Checkout(self.cfg);self.orders=Orders(self.cfg);self.orders.settings(self.u,self.b,self.k,{'enabled':True});self.svc.configure(self.t,self.b,{'collection':True,'delivery':True,'expected_revision':0})
        self.path='/api/v1/public/pcom/storefront/'+self.b
        self.version=self.cat.public(self.k)['version']
    def basket(self,mode='collection'):
        return {'version':self.version,'lines':[{'entry_id':self.e,'variant_sku':None,'quantity':2}],'mode':mode}
    def payload(self,mode='collection'):
        b=self.basket(mode);terms=self.svc.quote(self.b,b,'test')['checkout'];return b|{'request_token':secrets.token_hex(32),'customer_name':'Test guest','customer_phone':'+256700000001','delivery_destination':'Synthetic destination' if mode=='delivery' else '', 'consent':{k:terms[k] for k in ('settings_revision','payment_method','currency','amount_minor')}|{'accepted':True}}
    def submit(self,d):return self.svc.submit(self.b,d,'test')
    def test_consent_and_quote(self):
        self.ready();d=self.payload();self.assertEqual(d['consent']['amount_minor'],90000)
        self.fail('explicit_consent_required',self.submit,d|{'consent':d['consent']|{'accepted':False}});self.fail('checkout_terms_changed',self.submit,d|{'consent':d['consent']|{'amount_minor':1}});self.fail('checkout_terms_changed',self.submit,d|{'consent':d['consent']|{'payment_method':'mobile_money'}})
        self.svc.configure(self.t,self.b,{'collection':True,'delivery':False,'expected_revision':1});self.fail('checkout_terms_changed',self.submit,d)
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM commerce_orders').fetchone()[0],0)
    def test_replay_and_privacy(self):
        self.ready();d=self.payload('delivery');a,new=self.submit(d);self.assertTrue(new);b,new=self.submit(d);self.assertFalse(new);self.assertEqual(a['id'],b['id']);self.fail('idempotency_conflict',self.submit,d|{'customer_name':'changed'});self.assertNotIn('Synthetic destination',str(a));self.assertNotIn('Test guest',str(self.svc.guest(a['id'],d['request_token'])));self.assertEqual(self.svc.merchant(self.t,self.b,a['id'])['delivery_destination'],'Synthetic destination');self.fail('not_found',self.svc.guest,a['id'],secrets.token_hex(32));self.fail('not_found',self.svc.merchant,self.vt,self.other,a['id'])
    def test_concurrent_replay(self):
        self.ready();d=self.payload();
        with ThreadPoolExecutor(2) as pool:r=list(pool.map(lambda _:self.submit(d),range(2)))
        self.assertCountEqual([x[1] for x in r],[True,False]);self.assertEqual(r[0][0]['id'],r[1][0]['id'])
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_checkout_orders').fetchone()[0],1);self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_fulfilment_events').fetchone()[0],1)
    def test_bound_storefront_default_blocks_legacy_orders(self):
        self.configure();self.review();self.publish();svc=Orders(self.cfg);svc.settings(self.u,self.b,self.k,{'enabled':True});v=self.cat.public(self.k)['version'];self.fail('explicit_checkout_required',svc.submit,'store',self.k,{'version':v,'lines':[{'entry_id':self.e,'variant_sku':None,'quantity':1}],'request_token':secrets.token_hex(32)},'test');self.assertEqual(self.http('/shop/'+self.b+'/checkout')[0],404)
    def test_legacy_amend_and_mode_locked(self):
        self.ready();d=self.payload();self.fail('explicit_checkout_required',self.orders.submit,'store',self.k,{k:d[k] for k in ('version','lines','request_token')},'test');a,_=self.submit(d);o=a['id'];self.fail('checkout_terms_locked',Transactions(self.cfg).amend,o,d['request_token'],{'version':self.version,'lines':d['lines'],'expected_revision':a['revision']});self.fail('checkout_terms_locked',Finance(self.cfg).merchant,self.u,self.b,o,{'action':'fulfilment','mode':'delivery','expected_revision':1})
    def test_independent_fulfilment_and_payment(self):
        self.ready();d=self.payload('delivery');r,_=self.submit(d);o=r['id'];self.fail('order_not_ready',self.svc.merchant,self.t,self.b,o,{'state':'ready','expected_revision':1})
        for state in ('accepted','in_progress','ready'):r=self.orders.merchant(self.u,self.b,o,{'state':state,'expected_revision':r['revision']})
        self.fail('fulfilment_not_completed',self.orders.merchant,self.u,self.b,o,{'state':'fulfilled','expected_revision':r['revision']});self.fail('fulfilment_transition_not_allowed',self.svc.merchant,self.t,self.b,o,{'state':'completed','expected_revision':1})
        for n,state in enumerate(('ready','dispatched','completed'),1):self.svc.merchant(self.t,self.b,o,{'state':state,'expected_revision':n})
        v=self.svc.guest(o,d['request_token']);self.assertEqual(v['payment_status'],'unrecorded');self.assertEqual(v['fulfilment']['state'],'completed');self.assertEqual(v['order_state'],'ready');r=self.orders.merchant(self.u,self.b,o,{'state':'fulfilled','expected_revision':r['revision']});self.assertEqual(r['state'],'fulfilled');Finance(self.cfg).merchant(self.u,self.b,o,{'action':'offline_receipt','amount_minor':90000,'currency':'UGX','request_key':secrets.token_hex(32)});v=self.svc.guest(o,d['request_token']);self.assertEqual(v['payment_status'],'received_declared');self.assertFalse(v['provider_verified'])
    def test_cancel_and_revoke(self):
        self.ready();d=self.payload();r,_=self.submit(d);o=r['id'];self.orders.guest(o,d['request_token'],True,{'expected_revision':r['revision']});self.assertEqual(self.svc.guest(o,d['request_token'])['fulfilment']['state'],'cancelled');self.review(2,publication=False,orders=False,appointments=False,requests=False);self.fail('not_found',self.submit,self.payload_from(d));self.assertFalse(self.submit(d)[1])
    def payload_from(self,d):return d|{'request_token':secrets.token_hex(32)}
    def test_http_and_validation(self):
        self.ready();self.assertIn('Guest checkout',self.http('/shop/'+self.b)[2]);self.assertIn('checkout-consent',self.http('/shop/'+self.b+'/checkout')[2]);d=self.payload();self.assertEqual(self.http(self.path+'/quote','POST',self.basket())[0],200);self.assertEqual(self.http(self.path+'/orders','POST',d|{'customer_phone':'bad'})[0],400);self.assertEqual(self.http(self.path+'/orders','POST',d|{'delivery_destination':'private address'})[0],400);self.assertEqual(self.http(self.path+'/orders','POST',d)[0],201);self.assertEqual(self.http(self.path+'/orders','POST',d)[0],200);self.assertNotIn('submit-order',self.http('/commerce/store/'+self.k)[2]);self.fail('not_found',self.svc.configure,self.vt,self.b)
    def test_immutable_consent(self):
        self.ready();r,_=self.submit(self.payload());
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('UPDATE pcom_checkout_orders SET amount_minor=1')
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM pcom_fulfilment_events')

    def test_stock_race_and_compensation(self):
        from tcdc.inventory import Inventory
        self.ready();branch=self.i.create_branch(self.u,self.b,'Synthetic stock','UTC')['id'];inv=Inventory(self.cfg.database);item=inv.create(self.u,self.b,branch,{'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'','on_hand':3,'schedule':None})['item_id'];a,_=self.submit(self.payload());b,_=self.submit(self.payload());self.assertEqual(inv.read(self.u,self.b,branch,item)['on_hand'],3)
        def accept(x):
            try:return self.orders.merchant(self.u,self.b,x['id'],{'state':'accepted','expected_revision':1,'branch_id':branch})
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:out=list(pool.map(accept,[a,b]))
        self.assertIn('insufficient_stock',out);win=next(x for x in out if isinstance(x,dict));self.assertEqual(inv.read(self.u,self.b,branch,item)['on_hand'],1);Transactions(self.cfg).compensate(self.u,self.b,win['id'],{'expected_revision':2,'reason':'Synthetic cancellation'});self.assertEqual(inv.read(self.u,self.b,branch,item)['on_hand'],3);self.assertEqual(self.svc.merchant(self.t,self.b,win['id'])['fulfilment']['state'],'cancelled')
    def test_upgrade_preserves_storefront(self):
        import shutil
        from tcdc.db import MIGRATIONS,migrate
        from tcdc.identity import Identity
        from tcdc.config import Config
        from tcdc.catalogue import Catalogue
        from tcdc.pcom import PCOM
        from tcdc.pcom_storefront import PersonalStorefront
        from tcdc.products import Products
        root=self.cfg.root/'upgrade';old=root/'migrations';old.mkdir(parents=True);[shutil.copy(f,old) for f in [f for f in sorted(MIGRATIONS.glob('*.sql')) if int(f.name.split('_')[0])<=24]];cfg=Config('test',root);migrate(cfg.database,old);i=Identity(cfg.database);u=i.register('old@example.test','password-12345','old')['id'];t=i.login('old@example.test','password-12345','test')['access_token'];b=i.create_business(u,'Legacy')['id'];PCOM(cfg).merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='products',country='UG',expected_revision=0));k=Catalogue(cfg.database).create(u,b,{'name':'Legacy catalogue'})['id'];PersonalStorefront(cfg).merchant(t,b,{'catalogue_id':k,'alias':'old-store','expected_revision':0});migrate(cfg.database);migrate(cfg.database)
        with connect(cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT current_alias FROM pcom_storefronts').fetchone()[0],'old-store');self.assertFalse(c.execute('PRAGMA foreign_key_check').fetchall());self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_checkout_orders').fetchone()[0],0)
