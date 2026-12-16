import hashlib,json,sqlite3,unittest
from concurrent.futures import ThreadPoolExecutor
from tcdc.governance import Governance
from tcdc.platform import Platform
from tcdc.global_ops import registry
from tcdc.identity import Fault
from tcdc.db import connect
from tcdc.backup import snapshot,rehearse
import test_global_ops as base
class GovernanceTests(unittest.TestCase):
    setUp=base.GlobalTests.setUp
    user=base.GlobalTests.user
    fail=base.GlobalTests.fail
    def svc(self):return Governance(self.cfg)
    def issue(self,profile):return Platform(self.cfg).provision('Local delegate','auditor',60,profile)
    def test_delegate_isolation(self):
        p=Platform(self.cfg);key=self.issue('incident_responder')['access_token'];self.assertEqual(p.read(key,'incidents')['items'],[])
        for resource in ('overview','businesses','audit','controls'):self.fail('platform_forbidden',p.read,key,resource)
        self.fail('platform_forbidden',p.change,key,'controls',{'reason':'test'});self.fail('platform_forbidden',self.s.policies,key);self.fail('platform_forbidden',self.svc().cases,key);self.fail('invalid_delegation',p.provision,'invalid','operator',60,'audit_reviewer')
    def test_rotation_revocation(self):
        p=Platform(self.cfg);x=self.issue('audit_reviewer');k=x['access_token'];self.assertIn('items',p.read(k,'audit'));y=p.rotate(x['id'],60);self.fail('platform_authentication_required',p.read,k,'audit');key=y['access_token'];self.fail('platform_forbidden',p.read,key,'overview');self.assertIn('items',p.read(key,'audit'));p.revoke(y['id']);self.fail('platform_authentication_required',p.read,key,'audit')
    def test_incident_updates(self):
        s=self.svc();p=Platform(self.cfg);x=p.change(self.op,'incidents',{'title':'Synthetic','severity':'high','reason':'Synthetic test'});id=x['id'];k=self.issue('incident_responder')['access_token'];d={'kind':'mitigation_recorded','expected_revision':1,'reason':'Synthetic'};self.fail('acknowledgement_required',s.incident,k,id,d);self.fail('platform_forbidden',s.incident,self.aud,id,{**d,'kind':'acknowledged'});self.assertEqual(s.incident(k,id,{**d,'kind':'acknowledged'})['revision'],2);self.fail('stale_revision',s.incident,k,id,d);self.assertEqual(s.incident(k,id,{**d,'expected_revision':2})['revision'],3);self.assertEqual(len(s.incident(k,id)['updates']),2);p.change(k,'incidents',{'expected_revision':3,'reason':'Synthetic resolution'},id);self.fail('transition_not_allowed',s.incident,k,id,{**d,'expected_revision':4})
    def test_privacy_isolation_and_withdraw(self):
        s=self.svc();self.fail('not_found',s.cases,self.other,self.b);self.fail('invalid_case',s.cases,self.token,self.b,{'kind':'access','name':'secret'});x=s.cases(self.token,self.b,{'kind':'erasure'});self.assertFalse(x['execution_enabled']);self.assertEqual(s.cases(self.other,self.other_b)['items'],[]);self.fail('not_found',s.cases,self.other,self.other_b,{'state':'withdrawn','expected_revision':1},x['id']);self.assertEqual(s.cases(self.token,self.b,{'state':'withdrawn','expected_revision':1},x['id'])['state'],'withdrawn')
    def test_privacy_review_concurrency(self):
        s=self.svc();x=s.cases(self.token,self.b,{'kind':'access'});id=x['id'];k=self.issue('privacy_reviewer')['access_token'];self.fail('platform_forbidden',s.cases,self.aud,None,{'state':'in_review','expected_revision':1,'reason':'Synthetic'},id)
        def review(_):
            try:s.cases(k,None,{'state':'in_review','expected_revision':1,'reason':'Synthetic'},id);return 'ok'
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(review,[1,2])),['ok','stale_revision'])
        self.fail('transition_not_allowed',s.cases,self.token,self.b,{'state':'withdrawn','expected_revision':2},id);r=s.cases(k,None,{'state':'closed_without_action','expected_revision':2,'reason':'Synthetic'},id);self.assertFalse(r['execution_enabled']);self.assertEqual(self.i.authenticate(self.token)['id'],self.u);self.assertNotIn('requested_by',str(s.cases(k)))
    def test_policy_review_not_activation(self):
        s=self.svc();d=self.s.policies(self.op,{'kind':'privacy','region':'GLOBAL','content':'Synthetic draft','expected_revision':0});k=self.issue('privacy_reviewer')['access_token'];body={'disposition':'reviewed_not_approved','content_sha256':d['content_sha256']};self.fail('platform_forbidden',self.s.policies,k,{'kind':'terms'});self.fail('self_review_forbidden',s.reviews,self.op,d['id'],body);self.fail('stale_review',s.reviews,k,d['id'],{**body,'content_sha256':'wrong'});self.fail('invalid_review',s.reviews,k,d['id'],{**body,'disposition':'approved'});r=s.reviews(k,d['id'],body);self.assertFalse(r['activation_enabled']);self.fail('already_reviewed',s.reviews,k,d['id'],body)
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM policy_reviews')
    def test_audit_pagination(self):
        p=Platform(self.cfg);s=self.svc();k=self.issue('audit_reviewer')['access_token'];self.fail('platform_forbidden',s.audit_page,self.issue('privacy_reviewer')['access_token']);self.fail('invalid_cursor',s.audit_page,k,True)
        for n in range(100):p.change(self.op,'controls',{'orders_paused':False,'requests_paused':False,'expected_revision':n,'reason':'Synthetic'})
        r=s.audit_page(k);self.assertTrue(r['has_more']);self.assertEqual(len(r['items']),100);self.assertEqual(r['sha256'],hashlib.sha256(json.dumps(r['items'],sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()).hexdigest());n=s.audit_page(k,r['next_cursor']);self.assertGreater(n['items'][0]['seq'],r['next_cursor']);self.assertFalse(n['has_more'])
    def test_locale_expansion(self):
        for loc in ('en','ar','fr','es','sw','de'):self.assertEqual(registry(loc)['labels'].keys(),registry('en')['labels'].keys())
        x=self.s.preferences(self.token,self.b,{'locale':'sw','region':'KE','currency':'USD','expected_revision':0});self.assertEqual(x['locale'],'sw')
    def test_recovery_delegation_and_link_rejection(self):
        s=self.svc();k=self.issue('incident_responder')['access_token'];s.cases(self.token,self.b,{'kind':'retention_review'});src=self.root/'snap';snapshot(self.cfg,src);out=self.root/'restore';r=rehearse(self.cfg,src,out);self.assertTrue(r['guest_tracking_keys_invalidated']);self.assertTrue(r['restore_quarantined']);self.assertFalse(r['activated']);self.assertEqual(Platform(self.cfg).read(k,'incidents')['items'],[])
        with connect(out/'rehearsal.sqlite3') as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM platform_credentials WHERE revoked_at IS NULL').fetchone()[0],0);self.assertEqual(c.execute('SELECT COUNT(*) FROM privacy_cases').fetchone()[0],1)
        alias=self.root/'alias';alias.symlink_to(src,target_is_directory=True)
        with self.assertRaises(ValueError):rehearse(self.cfg,alias,self.root/'bad')
        hard=self.root/'hard';hard.hardlink_to(src/'snapshot.sqlite3')
        with self.assertRaises(ValueError):rehearse(self.cfg,src,self.root/'bad2')
        with self.assertRaises(ValueError):snapshot(self.cfg,self.cfg.root/'nested')
