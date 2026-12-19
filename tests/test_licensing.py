try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import unittest, secrets, sqlite3, shutil
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from tcdc.licensing import Licensing,PLANS,plan,gate
from tcdc.identity import Identity,Fault
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.industry import Industry
from tcdc.qr import QR
from tcdc.orders import Orders
from tcdc.requests import Requests
import test_commerce as base

class LicenceTests(unittest.TestCase):
    setUp=base.CommerceTests.setUp
    replace=base.CommerceTests.replace
    publish=base.CommerceTests.publish
    line=base.CommerceTests.line
    def change(self,action='issue',rev=0,**kw): return Licensing(self.cfg.database).change(self.b,action,rev,'operator','synthetic test',**kw)
    def issue(self,p='starter',days=30,**kw):return self.change(plan_id=p,days=days,**kw)
    def fail(self,code,fn,*args,**kw):
        with self.assertRaises(Fault) as x:fn(*args,**kw)
        self.assertEqual(x.exception.code,code)
    def test_plans_and_unassigned(self):
        self.assertEqual(len(PLANS),4);self.assertTrue(all(plan(p)['price'] is None for p in PLANS));self.assertEqual(Licensing(self.cfg.database).read(self.u,self.b)['effective_status'],'unassigned_local')
    def test_lifecycle(self):
        r=self.issue();self.assertEqual(r['effective_status'],'active');self.assertFalse(r['billing_live']);self.fail('stale_revision',self.change,'suspend',0);self.change('suspend',1);self.assertEqual(self.change('renew',2,days=5)['effective_status'],'suspended');self.assertEqual(self.change('resume',3)['effective_status'],'active');self.assertEqual(self.change('terminate',4)['effective_status'],'terminated');self.fail('licence_terminated',self.change,'renew',5,days=2)
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM licence_events').fetchone()[0],5)
            for stmt in ('DELETE FROM licence_events','UPDATE licence_events SET reason=\'x\''):
                with self.assertRaises(sqlite3.IntegrityError):c.execute(stmt)
    def test_expiry_and_renew(self):
        r=self.issue(days=1); end=r['licence']['expires_at']
        with patch('tcdc.licensing.now',return_value=end):
            self.assertEqual(Licensing(self.cfg.database).read(self.u,self.b)['effective_status'],'expired');self.fail('licence_inactive',self.cat.create,self.u,self.b,{'name':'New'});self.assertEqual(self.change('renew',1,days=1)['effective_status'],'active')
    def test_catalogue_quota_both_paths(self):
        self.issue();Industry(self.cfg.database).create(self.u,self.b,{'package_id':'fashion','package_version':1,'name':'New'});self.fail('licence_quota_exceeded',self.cat.create,self.u,self.b,{'name':'Third'});self.fail('licence_quota_exceeded',Industry(self.cfg.database).create,self.u,self.b,{'package_id':'fashion','package_version':1,'name':'Third'})
    def test_concurrent_quota(self):
        self.issue()
        def create(n):
            try:self.cat.create(self.u,self.b,{'name':'New '+str(n)});return 'ok'
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as ex:self.assertEqual(sorted(ex.map(create,[1,2])),['licence_quota_exceeded','ok'])
    def test_branch_qr_limits(self):
        self.issue();i=Identity(self.cfg.database);i.create_branch(self.u,self.b,'Main','UTC');self.fail('licence_quota_exceeded',i.create_branch,self.u,self.b,'Other','UTC');q=QR(self.cfg.database);d={'catalogue_id':self.k,'kind':'business','label':'Entrance'}
        for _ in range(10):q.create(self.u,self.b,d)
        self.fail('licence_quota_exceeded',q.create,self.u,self.b,d)
    def test_tenant_permissions(self):
        self.issue();i=Identity(self.cfg.database);v=i.register('other@sample.test','password-12345','test')['id'];l=Licensing(self.cfg.database);self.fail('not_found',l.read,v,self.b);branch=i.create_branch(self.u,self.b,'Main','UTC')['id'];i.grant(self.u,self.b,v,'staff',branch);self.fail('forbidden',l.read,v,self.b);i.grant(self.u,self.b,v,'manager',None);self.assertEqual(l.read(v,self.b)['effective_status'],'active');i.revoke(self.u,self.b,v);self.fail('not_found',l.read,v,self.b)
    def test_feature_and_existing_orders(self):
        o=Orders(self.cfg);r=Requests(self.cfg);i=Identity(self.cfg.database);branch=i.create_branch(self.u,self.b,'Main','UTC')['id'];r.settings(self.u,self.b,self.k,{'kind':'quote','enabled':True});o.settings(self.u,self.b,self.k,{'enabled':True});self.issue();self.assertEqual(r.discover('store',self.k)['modes'],[]);self.fail('licence_feature_unavailable',r.settings,self.u,self.b,self.k,{'kind':'quote','enabled':True});self.fail('licence_feature_unavailable',r.submit,'store',self.k,{'request_token':secrets.token_hex(32),'version':1,'kind':'quote','branch_id':branch,'details':{'entry_id':self.e,'quantity':1,'requirements':'Test'}},'local');d={'request_token':secrets.token_hex(32),'version':1,'lines':[self.line()]};order=o.submit('store',self.k,d,'test')[0];self.change('suspend',1);self.assertFalse(o.settings(self.u,self.b,self.k)['enabled']);self.fail('licence_inactive',o.submit,'store',self.k,{**d,'request_token':secrets.token_hex(32)},'test');self.assertEqual(o.submit('store',self.k,d,'test')[0]['id'],order['id']);self.assertEqual(o.merchant(self.u,self.b,order['id'],{'state':'accepted','expected_revision':1})['state'],'accepted');self.assertEqual(self.cat.public(self.k)['version'],1);self.fail('licence_inactive',self.publish)
    def test_terms_and_existing_usage(self):
        self.fail('invalid_deployment_mode',self.issue,'starter',deployment_mode='dedicated_requested');self.fail('invalid_licence_terms',self.issue,'starter',days=True);self.cat.create(self.u,self.b,{'name':'2'});self.cat.create(self.u,self.b,{'name':'3'});self.fail('existing_usage_exceeds_plan',self.issue);r=self.issue('enterprise',deployment_mode='dedicated_requested');self.assertTrue(r['plan']['white_label_eligible']);self.assertFalse(r['dedicated_provisioned']);self.assertFalse(r['white_label_activated'])
    def test_migration(self):
        p=self.cfg.root/'old';p.mkdir();[shutil.copy(f,p) for f in MIGRATIONS.glob('*.sql') if f.name<'0011'];db=self.cfg.root/'old.sqlite';migrate(db,p);i=Identity(db);u=i.register('old@sample.test','password-12345','test')['id'];b=i.create_business(u,'Existing')['id'];migrate(db);self.assertEqual(Licensing(db).read(u,b)['effective_status'],'unassigned_local')
        with connect(db) as c:self.assertEqual(c.execute('SELECT count(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
