try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import secrets, sqlite3, tempfile, unittest, shutil
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from tcdc.config import Config
from tcdc.db import migrate, connect, MIGRATIONS
from tcdc.identity import Identity, Fault
from tcdc.pcom_identity import CommercialIdentity
from tcdc.pcom import PCOM, REVIEWS, CAPABILITIES
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.inventory import Inventory
from tcdc.platform import Platform
from tcdc.requests import Requests
from tcdc.qr import QR
from tcdc.release_gate import disposition

class CommercialIdentityTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.cfg=Config('test',Path(tmp.name));migrate(self.cfg.database);self.i=Identity(self.cfg.database);self.s=CommercialIdentity(self.cfg)
    def data(self,**kw):
        return dict(account_name='Synthetic merchant',phone='+256000000000',business_name='Sample products',legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',timezone='Africa/Kampala',request_key=secrets.token_hex(24))|kw
    def register(self,**kw):
        d=self.data(**kw);email='owner@example.test';r=self.s.register(d|{'email':email,'password':'password-12345'},'test');t=self.i.login(email,'password-12345','test')['access_token'];return r['account_id'],t,r['profile']
    def legacy(self,name='other'):
        email=name+'@example.test';u=self.i.register(email,'password-12345',name)['id'];return u,self.i.login(email,'password-12345',name)['access_token']
    def fail(self,code,fn,*a):
        with self.assertRaises(Fault) as cm:fn(*a)
        self.assertEqual(cm.exception.code,code)
    def counts(self):
        with connect(self.cfg.database) as c:return {t:c.execute('SELECT COUNT(*) FROM '+t).fetchone()[0] for t in ('users','businesses','memberships','pcom_accounts','pcom_profiles','pcom_profile_events','branches','pcom_locations','pcom_profile_creations','identity_audit')}
    def test_atomic_signup_and_default_private(self):
        u,t,p=self.register();self.assertEqual(self.i.authenticate(t)['id'],u);self.assertFalse(any(p['participation']['local_capabilities'].values()));self.assertFalse(p['participation']['payment_enabled']);self.assertEqual(p['default_location']['kind'],'private_inventory');self.assertFalse(p['default_location']['public_address']);self.assertEqual(set(self.counts().values()),{1,3});self.assertEqual(self.i.branches(u,p['id'])[0]['id'],p['default_location']['id']);self.assertFalse(self.s.account(t)['contact_verified']);self.assertEqual(self.s.account(t)['phone'],'+256000000000')
    def test_invalid_signup_and_duplicate_leave_no_orphans(self):
        before=self.counts();d=self.data(timezone='Mars/Olympus')|{'email':'owner@example.test','password':'password-12345'};self.fail('invalid_timezone',self.s.register,d,'test');self.assertEqual(self.counts(),before);self.fail('invalid_phone',self.s.register,d|{'timezone':'UTC','phone':'abc'},'test');self.assertEqual(self.counts(),before);self.register();after=self.counts();self.fail('account_unavailable',self.s.register,d|{'timezone':'UTC'},'test');self.assertEqual(self.counts(),after)
    def test_injected_failure_rolls_back_registration(self):
        before=self.counts();d=self.data()|{'email':'owner@example.test','password':'password-12345'}
        with patch('tcdc.pcom_identity.location',side_effect=RuntimeError('injected')):
            with self.assertRaises(RuntimeError):self.s.register(d,'test')
        self.assertEqual(self.counts(),before)
    def test_existing_account_atomic_conversion_and_legacy_route_block(self):
        u,t=self.legacy();old=self.i.create_business(u,'Legacy tenant')['id'];p,created=self.s.profiles(t,self.data());self.assertTrue(created);self.assertNotEqual(old,p['id']);self.assertEqual(len(self.i.businesses(u)),2);self.fail('pcom_onboarding_required',self.i.create_business,u,'Bypass');self.assertFalse(PCOM(self.cfg).merchant(t,old)['enrolled']);self.assertTrue(PCOM(self.cfg).merchant(t,p['id'])['enrolled'])
    def test_concurrent_replay_one_profile(self):
        u,t,p=self.register();d=self.data(business_name='Services',activity='services',operating_model='mobile')
        with ThreadPoolExecutor(2) as pool:r=list(pool.map(lambda _:self.s.profiles(t,d),range(2)))
        self.assertCountEqual([x[1] for x in r],[True,False]);self.assertEqual(r[0][0]['id'],r[1][0]['id']);self.assertEqual(len(self.s.profiles(t)['items']),2);self.assertEqual(r[0][0]['default_location']['kind'],'mobile_service_area');self.fail('request_key_conflict',self.s.profiles,t,d|{'business_name':'Changed'})
    def test_concurrent_duplicate_signup(self):
        d=self.data()|{'email':'race@example.test','password':'password-12345'}
        def f(n):
            try:return self.s.register(d,'ip'+str(n))['account_id']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:out=list(pool.map(f,range(2)))
        self.assertEqual(out.count('account_unavailable'),1);self.assertEqual(self.counts()['businesses'],1);self.assertEqual(self.counts()['pcom_locations'],1)
    def test_cross_tenant_and_staff_private_location(self):
        u,t,p=self.register();b=p['id'];v,vt=self.legacy();self.fail('not_found',self.s.locations,vt,b);self.assertEqual(self.s.profiles(vt)['items'],[]);self.i.grant(u,b,v,'staff',p['default_location']['id']);self.fail('forbidden',self.s.locations,vt,b);self.assertEqual(self.s.profiles(vt)['items'],[]);self.i.grant(u,b,v,'manager',None);self.assertEqual(len(self.s.locations(vt,b)['items']),1);self.fail('forbidden',self.s.locations,vt,b,{'kind':'warehouse','private_label':'Private','timezone':'UTC'});self.assertFalse(self.s.account(vt)['enrolled'])
    def test_location_labels_not_public_and_no_legacy_branch_bypass(self):
        u,t,p=self.register();b=p['id'];l=self.s.locations(t,b,{'kind':'collection_point','private_label':'Synthetic private label 99','timezone':'Africa/Kampala'});self.assertFalse(l['pickup_enabled']);self.assertFalse(l['public_address']);self.fail('pcom_location_required',self.i.create_branch,u,b,'Sensitive address','UTC');self.fail('invalid_location',self.s.locations,t,b,{'kind':'collection_point','private_label':'Private','timezone':'UTC','address':'secret'});self.assertNotIn('Synthetic private label 99',str(self.i.branches(u,b)));self.assertNotIn('+256000000000',str(self.i.businesses(u)));self.assertNotIn('+256000000000',str(self.s.profiles(t)))
        op=Platform(self.cfg).provision('Synthetic','operator',30)['access_token'];__import__('tests.approvals',fromlist=['approve']).approve(self.cfg.database,b);PCOM(self.cfg).institutional(op,b,{k:True for k in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':1,'reason':'Synthetic'});cat=Catalogue(self.cfg.database);k=cat.create(u,b,{'name':'Products'})['id'];cat.entry(u,b,k,{'name':'Bag','kind':'product'});cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']});r=Requests(self.cfg);r.settings(u,b,k,{'kind':'appointment','enabled':True});self.assertNotIn('Synthetic private label 99',str(r.discover('store',k)));q=QR(self.cfg.database).create(u,b,{'catalogue_id':k,'kind':'branch','branch_id':l['id'],'label':'Location'})['id'];self.assertNotIn('Synthetic private label 99',str(QR(self.cfg.database).resolve(q)))
    def test_inventory_reuses_default_branch_and_isolation(self):
        u,t,p=self.register();b=p['id'];branch=p['default_location']['id'];other,_=self.s.profiles(t,self.data(business_name='Other'));cat=Catalogue(self.cfg.database);k=cat.create(u,b,{'name':'Products'})['id'];e=cat.entry(u,b,k,{'name':'Bag','kind':'product'})['id'];Products(self.cfg.database).replace(u,b,k,e,{'expected_revision':cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}});inv=Inventory(self.cfg.database);item=inv.create(u,b,branch,{'catalogue_id':k,'entry_id':e,'variant_sku':'','on_hand':12})['item_id'];self.assertEqual(inv.read(u,b,branch,item)['available'],12);self.fail('not_found',inv.read,u,other['id'],branch,item);self.fail('pcom_publication_disabled',cat.publish,u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
    def test_existing_account_metadata_not_silently_changed(self):
        u,t,p=self.register();before=self.counts();self.fail('account_details_mismatch',self.s.profiles,t,self.data(phone='+256111111111'));self.assertEqual(self.counts(),before)
    def test_legacy_locations_require_review(self):
        u,t=self.legacy();b=self.i.create_business(u,'Old')['id'];self.i.create_branch(u,b,'Legacy branch','UTC');PCOM(self.cfg).merchant(t,b,{k:v for k,v in self.data().items() if k in ('legal_identity','workspace','operating_model','activity','country')}|{'expected_revision':0});self.assertTrue(self.s.locations(t,b)['legacy_branches_require_review']);self.fail('legacy_location_review_required',self.s.locations,t,b,{'kind':'warehouse','private_label':'Private','timezone':'UTC'})
    def test_upgrade_preserves_b01_and_no_go(self):
        p=self.cfg.root/'old';p.mkdir();[shutil.copy(f,p) for f in [f for f in sorted(MIGRATIONS.glob('*.sql')) if int(f.name.split('_')[0])<=22]];db=self.cfg.root/'old.sqlite';migrate(db,p);u=Identity(db).register('old@example.test','password-12345','old')['id'];b=Identity(db).create_business(u,'Existing')['id'];migrate(db);migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Existing');self.assertEqual(c.execute('SELECT COUNT(*) FROM pcom_accounts').fetchone()[0],0);self.assertFalse(c.execute('PRAGMA foreign_key_check').fetchall())
        self.assertFalse(disposition(self.cfg)['release_ready']);self.assertEqual(disposition(self.cfg)['candidate'],'0.38.0')
