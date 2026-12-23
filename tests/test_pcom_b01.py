try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import json, secrets, sqlite3, tempfile, unittest, shutil
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from tcdc.config import Config
from tcdc.db import migrate, connect, MIGRATIONS
from tcdc.identity import Identity, Fault, now
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.qr import QR
from tcdc.platform import Platform
from tcdc.pcom import PCOM, REVIEWS, CAPABILITIES
from tcdc.release_gate import disposition

class PCOMFoundationTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.cfg=Config('test',Path(t.name));migrate(self.cfg.database)
        self.i=Identity(self.cfg.database);self.u,self.token=self.account('owner');self.v,self.other_token=self.account('other');self.b=self.i.create_business(self.u,'Sample shop')['id'];self.other=self.i.create_business(self.v,'Other')['id'];self.p=PCOM(self.cfg);self.op=Platform(self.cfg).provision('Synthetic operator','operator',30)['access_token'];self.cat=Catalogue(self.cfg.database);self.k=self.cat.create(self.u,self.b,{'name':'Products'})['id'];self.e=self.cat.entry(self.u,self.b,self.k,{'name':'Shirt','kind':'product'})['id'];Products(self.cfg.database).replace(self.u,self.b,self.k,self.e,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}});self.branch=self.i.create_branch(self.u,self.b,'Private inventory','Africa/Kampala')['id']
    def account(self,label):
        email=label+'@example.test';return self.i.register(email,'password-12345',label)['id'],self.i.login(email,'password-12345',label)['access_token']
    def classification(self,rev=0,**kw): return dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=rev,**{})|kw
    def enrol(self,**kw):return self.p.merchant(self.token,self.b,self.classification(**kw))
    def review(self,rev=1,**kw):
        from tests.approvals import approve;approve(self.cfg.database,self.b)
        return self.p.institutional(self.op,self.b,({k:True for k in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':rev,'reason':'Synthetic review only'}|kw))
    def publish(self):return self.cat.publish(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision']})
    def fail(self,code,fn,*a):
        with self.assertRaises(Fault) as cm:fn(*a)
        self.assertEqual(cm.exception.code,code)
    def test_legacy_and_private_default(self):
        self.assertFalse(self.p.merchant(self.token,self.b)['enrolled']);self.publish();self.fail('withdraw_before_enrolment',self.enrol);self.cat.withdraw(self.u,self.b,self.k);v=self.enrol();self.assertFalse(any(v['local_capabilities'].values()));self.assertFalse(v['payment_enabled']);self.fail('pcom_publication_disabled',self.publish);self.assertEqual(self.p.merchant(self.other_token,self.other)['revision'],0)
    def test_independent_classifications(self):
        v=self.enrol(legal_identity='company',workspace='personal',operating_model='online',activity='services');self.assertEqual(v['classification']['legal_identity'],'company');self.assertEqual(v['classification']['workspace'],'personal');self.fail('invalid_classification',self.p.merchant,self.token,self.b,self.classification(1,activity=[]));self.fail('invalid_country_code',self.p.merchant,self.token,self.b,self.classification(1,country='Uganda'))
    def test_no_self_approval(self):
        self.enrol();self.fail('invalid_classification',self.p.merchant,self.token,self.b,self.classification(1,publication=True));self.fail('platform_authentication_required',self.p.institutional,self.token,self.b,{});self.fail('not_found',self.p.merchant,self.other_token,self.b);self.i.grant(self.u,self.b,self.v,'manager',None);self.assertTrue(self.p.merchant(self.other_token,self.b)['enrolled']);self.fail('forbidden',self.p.merchant,self.other_token,self.b,self.classification(1))
    def test_operator_authority_and_prerequisites(self):
        self.enrol();a=Platform(self.cfg).provision('Audit','auditor',30)['access_token'];self.fail('platform_forbidden',self.p.institutional,a,self.b)
        d={k:True for k in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic','contact_review':False};self.fail('review_prerequisites_required',self.p.institutional,self.op,self.b,d);v=self.review();self.assertFalse(v['production_identity_verified']);self.assertFalse(v['legal_eligibility_verified']);self.assertFalse(v['payment_enabled'])
    def test_publication_independent(self):
        self.enrol();self.review(orders=False,appointments=False,requests=False);self.publish();self.assertEqual(self.cat.public(self.k)['name'],'Products');self.fail('pcom_orders_disabled',Orders(self.cfg).settings,self.u,self.b,self.k,{'enabled':True});self.fail('pcom_appointments_disabled',Requests(self.cfg).settings,self.u,self.b,self.k,{'kind':'appointment','enabled':True});self.assertEqual(Requests(self.cfg).discover('store',self.k)['modes'],[])
    def test_appointment_and_order_independent(self):
        self.enrol();self.review(orders=False,requests=False);self.publish();r=Requests(self.cfg);r.settings(self.u,self.b,self.k,{'kind':'appointment','enabled':True});resource=r.resources(self.u,self.b,{'catalogue_id':self.k,'branch_id':self.branch,'kind':'appointment','label':'Nails'})['id'];start=now()+3600;v=r.submit('store',self.k,{'request_token':secrets.token_hex(32),'version':1,'kind':'appointment','branch_id':self.branch,'details':{'resource_id':resource,'starts_at':start,'ends_at':start+3600}},'test')[0];self.assertEqual(v['state'],'submitted');self.fail('pcom_requests_disabled',r.settings,self.u,self.b,self.k,{'kind':'quote','enabled':True});self.review(2,orders=True,appointments=False,requests=False);self.assertEqual(r.discover('store',self.k)['modes'],[]);self.fail('pcom_appointments_disabled',r.merchant,self.u,self.b,v['id'],{'action':'confirm','expected_revision':1})
    def test_revocation_blocks_new_acceptance_preserves_history(self):
        self.enrol();self.review();self.publish();s=Orders(self.cfg);s.settings(self.u,self.b,self.k,{'enabled':True});d={'request_token':secrets.token_hex(32),'version':1,'lines':[{'entry_id':self.e,'variant_sku':None,'quantity':1}]};o=s.submit('store',self.k,d,'test')[0];self.review(2,orders=False);self.fail('pcom_orders_disabled',s.merchant,self.u,self.b,o['id'],{'state':'accepted','expected_revision':1});self.fail('pcom_orders_disabled',s.submit,'store',self.k,{**d,'request_token':secrets.token_hex(32)},'test');self.assertEqual(s.guest(o['id'],d['request_token'])['state'],'submitted');self.assertEqual(s.merchant(self.u,self.b,o['id'],{'state':'rejected','expected_revision':1})['state'],'rejected')
    def test_withdraw_qr_and_no_automatic_republication(self):
        self.enrol();self.review();self.publish();q=QR(self.cfg.database).create(self.u,self.b,{'catalogue_id':self.k,'kind':'business','label':'Shop'})['id'];self.review(2,publication=False,orders=False,appointments=False,requests=False);self.fail('not_found',self.cat.public,self.k);self.fail('not_found',QR(self.cfg.database).resolve,q);self.review(3);self.fail('not_found',self.cat.public,self.k);self.publish();self.assertEqual(QR(self.cfg.database).resolve(q)['name'],'Products')
    def test_workspace_preserves_review_other_change_resets(self):
        self.enrol();self.review();self.publish();v=self.p.merchant(self.token,self.b,self.classification(2,workspace='microbusiness'));self.assertTrue(v['local_capabilities']['orders']);self.assertEqual(self.cat.public(self.k)['name'],'Products');v=self.p.merchant(self.token,self.b,self.classification(3,workspace='microbusiness',country='KE'));self.assertFalse(any(v['local_reviews'].values()));self.fail('not_found',self.cat.public,self.k)
    def test_revision_race_and_immutable_audit(self):
        self.enrol()
        def work(_):
            try:return self.review()['revision']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool: self.assertCountEqual(list(pool.map(work,[0,1])),[2,'stale_revision'])
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_profile_events').fetchone()[0],2)
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM pcom_profile_events')
    def test_upgrade_preserves_legacy_and_release_no_go(self):
        p=self.cfg.root/'old-migrations';p.mkdir();[shutil.copy(f,p) for f in [f for f in sorted(MIGRATIONS.glob('*.sql')) if int(f.name.split('_')[0])<=21]];db=self.cfg.root/'old.sqlite';migrate(db,p);u=Identity(db).register('old@example.test','password-12345','old')['id'];b=Identity(db).create_business(u,'Legacy')['id'];migrate(db);migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Legacy');self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_profiles').fetchone()[0],0)
        d=disposition(self.cfg);self.assertFalse(d['release_ready']);self.assertFalse(d['pcom_public_activation_authorized']);self.assertEqual(d['candidate'],'0.38.0')
