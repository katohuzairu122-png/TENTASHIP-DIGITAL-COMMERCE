import secrets, sqlite3, unittest
from concurrent.futures import ThreadPoolExecutor
from tcdc.db import connect
from tcdc.identity import Identity, Fault
from tcdc.licensing import Licensing
from tcdc.subscriptions import Subscriptions
from tcdc.orders import Orders
from tcdc.qr import QR
import test_commerce as base

class SubscriptionTests(unittest.TestCase):
    setUp=base.CommerceTests.setUp
    replace=base.CommerceTests.replace
    publish=base.CommerceTests.publish
    line=base.CommerceTests.line
    def svc(self):return Subscriptions(self.cfg.database)
    def change(self,action='issue',rev=0,**kw):return Licensing(self.cfg.database).change(self.b,action,rev,'operator','synthetic test',**kw)
    def issue(self,plan='growth',**kw):return self.change(plan_id=plan,days=30,**kw)
    def fail(self,code,fn,*args,**kw):
        with self.assertRaises(Fault) as err:fn(*args,**kw)
        self.assertEqual(err.exception.code,code)
    def test_strict_mode_preserves_existing_orders_and_browsing(self):
        o=Orders(self.cfg);o.settings(self.u,self.b,self.k,{'enabled':True});d={'request_token':secrets.token_hex(32),'version':1,'lines':[self.line()]};order=o.submit('store',self.k,d,'local')[0]
        self.svc().policy(True,0,'operator','synthetic only');self.fail('licence_required',self.cat.create,self.u,self.b,{'name':'Another'});self.fail('licence_required',self.cat.update,self.u,self.b,self.k,{'name':'Changed'});self.fail('licence_required',o.submit,'store',self.k,{**d,'request_token':secrets.token_hex(32)},'local');self.assertEqual(o.submit('store',self.k,d,'local')[0]['id'],order['id']);self.assertEqual(o.merchant(self.u,self.b,order['id'],{'state':'accepted','expected_revision':1})['state'],'accepted');self.assertEqual(self.cat.public(self.k)['version'],1)
        self.issue();self.cat.update(self.u,self.b,self.k,{'name':'Allowed'});self.assertTrue(self.svc().view(self.u,self.b)['enforcement']['strict'])
    def test_policy_revision_and_audit(self):
        s=self.svc();self.assertEqual(s.policy(True,0,'operator','synthetic only')['revision'],1);self.fail('stale_revision',s.policy,False,0,'operator','test');self.fail('invalid_policy',s.policy,1,1,'operator','test');self.assertFalse(s.policy(False,1,'operator','test')['strict']);self.cat.create(self.u,self.b,{'name':'Compatibility'})
        with connect(self.cfg.database) as c:self.assertEqual(c.execute("SELECT COUNT(*) FROM platform_events WHERE action='licence.policy'").fetchone()[0],2)
    def test_plan_change_no_financial_effect(self):
        start=self.issue('starter');r=self.change('change_plan',1,plan_id='growth');self.assertEqual(r['licence']['expires_at'],start['licence']['expires_at']);self.assertEqual(r['licence']['starts_at'],start['licence']['starts_at']);self.assertEqual(r['plan']['id'],'growth');self.assertFalse(r['billing_live']);self.fail('stale_revision',self.change,'change_plan',1,plan_id='enterprise');self.fail('unchanged_plan',self.change,'change_plan',2,plan_id='growth');self.assertEqual(self.change('change_plan',2,plan_id='starter')['plan']['id'],'starter')
    def test_downgrade_usage_and_dedicated(self):
        self.issue('enterprise',deployment_mode='dedicated_requested');self.fail('invalid_deployment_mode',self.change,'change_plan',1,plan_id='growth');self.cat.create(self.u,self.b,{'name':'2'});self.cat.create(self.u,self.b,{'name':'3'});self.fail('existing_usage_exceeds_plan',self.change,'change_plan',1,plan_id='starter',deployment_mode='shared');self.assertEqual(self.change('change_plan',1,plan_id='growth',deployment_mode='shared')['licence']['deployment_mode'],'shared')
    def test_concurrent_plan_changes(self):
        self.issue('starter')
        def switch(p):
            try:self.change('change_plan',1,plan_id=p);return 'ok'
            except Fault as ex:return ex.code
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(switch,['growth','enterprise'])),['ok','stale_revision'])
    def test_rehearsal_idempotent_immutable_and_no_grant(self):
        self.issue();s=self.svc();d=s.rehearse(self.b,1,'SIM-test','KWD',2500,2000,'operator','synthetic');self.assertEqual(d['difference_minor'],-500);self.assertEqual(d['result'],'discrepancy');self.assertFalse(d['settlement_verified']);self.assertEqual(s.rehearse(self.b,1,'SIM-test','KWD',2500,2000,'operator','synthetic')['id'],d['id']);self.fail('idempotency_conflict',s.rehearse,self.b,1,'SIM-test','KWD',2500,2500,'operator','test');self.fail('synthetic_reference_required',s.rehearse,self.b,1,'REAL-test','KWD',1,1,'operator','test');self.fail('invalid_rehearsal',s.rehearse,self.b,1,'SIM-bad','KWD',True,0,'operator','test');self.assertEqual(Licensing(self.cfg.database).read(self.u,self.b)['licence']['revision'],1)
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT COUNT(*) FROM subscription_rehearsals').fetchone()[0],1)
            for stmt in ('DELETE FROM subscription_rehearsals','UPDATE subscription_rehearsals SET observed_minor=0'):
                with self.assertRaises(sqlite3.IntegrityError):c.execute(stmt)
    def test_stale_rehearsal_and_expired_licence(self):
        self.issue();self.change('suspend',1);s=self.svc();self.fail('stale_revision',s.rehearse,self.b,1,'SIM-old','USD',10,10,'operator','test');self.assertEqual(s.rehearse(self.b,2,'SIM-new','USD',10,10,'operator','test')['result'],'matched');self.assertEqual(Licensing(self.cfg.database).read(self.u,self.b)['effective_status'],'suspended');self.fail('licence_inactive',self.change,'change_plan',2,plan_id='enterprise')
    def test_drafts_eligibility_revision_and_idempotency(self):
        s=self.svc();d={'kind':'white_label','label':'Test brand','expected_revision':1};self.fail('licence_required',s.draft,self.u,self.b,d);self.issue('starter');self.fail('deployment_not_eligible',s.draft,self.u,self.b,d);self.change('change_plan',1,plan_id='enterprise',deployment_mode='dedicated_requested');self.fail('stale_revision',s.draft,self.u,self.b,d);d['expected_revision']=2;a=s.draft(self.u,self.b,d);self.assertFalse(a['provisioned']);self.assertEqual(a,s.draft(self.u,self.b,d));self.fail('deployment_draft_exists',s.draft,self.u,self.b,{**d,'label':'Other'});s.draft(self.u,self.b,{**d,'kind':'dedicated'});self.change('change_plan',2,plan_id='growth',deployment_mode='shared');self.assertTrue(all(x['status']=='stale' for x in s.view(self.u,self.b)['deployment_drafts']))
    def test_tenant_and_role_permissions(self):
        self.issue('white_label');s=self.svc();i=Identity(self.cfg.database);v=i.register('other@test.example','password-12345','test')['id'];d={'kind':'white_label','label':'Test','expected_revision':1};self.fail('not_found',s.view,v,self.b);self.fail('not_found',s.draft,v,self.b,d);i.grant(self.u,self.b,v,'manager',None);self.fail('forbidden',s.draft,v,self.b,d);self.assertFalse(s.view(v,self.b)['billing_live']);i.revoke(self.u,self.b,v);self.fail('not_found',s.view,v,self.b)
    def test_qr_and_withdrawal_safety(self):
        q=QR(self.cfg.database);r=q.create(self.u,self.b,{'catalogue_id':self.k,'kind':'business','label':'Entrance'});self.issue();self.change('suspend',1);q.change(self.u,self.b,r['id'],{'status':'disabled','expected_revision':1});self.fail('licence_inactive',q.change,self.u,self.b,r['id'],{'status':'active','expected_revision':2});self.cat.withdraw(self.u,self.b,self.k)
