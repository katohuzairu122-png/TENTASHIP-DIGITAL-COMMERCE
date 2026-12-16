import unittest,json,sqlite3
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from tcdc.integration_controls import IntegrationControls
from tcdc.integrations import Integrations
from tcdc.identity import Fault,now
from tcdc.db import connect
from tcdc.licensing import Licensing
from tcdc.subscriptions import Subscriptions
from tcdc.platform import Platform
import test_integrations as base

class IntegrationControlTests(unittest.TestCase):
    setUp=base.IntegrationTests.setUp
    replace=base.IntegrationTests.replace
    publish=base.IntegrationTests.publish
    line=base.IntegrationTests.line
    payload=base.IntegrationTests.payload
    submit=base.IntegrationTests.submit
    transition=base.IntegrationTests.transition
    fail=base.IntegrationTests.fail
    issue=base.IntegrationTests.issue
    def svc(self):return IntegrationControls(self.cfg)
    def draft(self,kind='webhook',target='Synthetic webhook'):
        return self.x.draft(self.b,self.t,{'kind':kind,'target':target})['id']
    def seq(self):
        with connect(self.cfg.database) as c:return c.execute('SELECT MAX(seq) FROM commerce_order_events WHERE business_id=?',(self.b,)).fetchone()[0]
    def queue(self):
        self.submit();return self.svc().queue(self.b,self.t,{'draft_id':self.draft(),'event_seq':self.seq()})
    def test_licence_and_suspension(self):
        k=self.issue('events:read')['access_token'];l=Licensing(self.cfg.database);l.change(self.b,'issue',0,'Local','Synthetic',plan_id='growth',days=10);self.assertEqual(self.x.events(k)['items'],[]);l.change(self.b,'suspend',1,'Local','Synthetic');self.fail('licence_inactive',self.x.events,k);self.fail('licence_inactive',self.issue);l.change(self.b,'resume',2,'Local','Synthetic');p=Platform(self.cfg);op=p.provision('Local','operator',30)['access_token'];p.change(op,'businesses',{'state':'paused','expected_revision':0,'reason':'Synthetic'},self.b);self.fail('integration_business_paused',self.x.events,k)
    def test_strict_unassigned(self):
        k=self.issue('events:read')['access_token'];Subscriptions(self.cfg.database).policy(True,0,'Local','Synthetic');self.fail('licence_required',self.x.events,k);self.fail('licence_required',self.issue)
    def test_rehearsal_idempotency_and_tenant(self):
        j=self.queue();s=self.svc();d={'draft_id':j['draft_id'],'event_seq':j['event_seq']};self.assertEqual(s.queue(self.b,self.t,d)['id'],j['id']);self.fail('not_found',s.queue,self.other_b,self.other_t,d);self.fail('not_found',s.attempt,self.other_b,self.other_t,j['id'],{'expected_revision':1,'outcome':'simulated_success'});self.assertEqual(s.read_jobs(self.other_b,self.other_t)['items'],[]);self.assertNotIn(self.secret,json.dumps(j))
    def test_retry_and_dead_letter(self):
        j=self.queue();s=self.svc();t=now();k=j['id']
        with patch('tcdc.integration_controls.now',return_value=t):a=s.attempt(self.b,self.t,k,{'expected_revision':1,'outcome':'simulated_failure'});self.assertEqual(a['next_at'],t+30);self.fail('retry_not_due',s.attempt,self.b,self.t,k,{'expected_revision':2,'outcome':'simulated_failure'})
        with patch('tcdc.integration_controls.now',return_value=t+30):a=s.attempt(self.b,self.t,k,{'expected_revision':2,'outcome':'simulated_failure'});self.assertEqual(a['next_at'],t+90)
        with patch('tcdc.integration_controls.now',return_value=t+90):a=s.attempt(self.b,self.t,k,{'expected_revision':3,'outcome':'simulated_failure'});self.assertEqual(a['state'],'dead_letter');self.assertFalse(a['external_delivery']);self.assertEqual(len(a['history']),3);self.fail('rehearsal_closed',s.attempt,self.b,self.t,k,{'expected_revision':4,'outcome':'simulated_success'})
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM integration_attempts')
            with self.assertRaises(sqlite3.IntegrityError):c.execute("UPDATE integration_rehearsals SET payload='{}'")
    def test_concurrent_attempt(self):
        j=self.queue();s=self.svc()
        def fn(_):
            try:return s.attempt(self.b,self.t,j['id'],{'expected_revision':1,'outcome':'simulated_success'})['state']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as p:self.assertEqual(sorted(p.map(fn,[0,1])),['simulated_success','stale_revision'])
    def test_removed_draft_blocks_attempt(self):
        j=self.queue();self.x.remove_draft(self.b,self.t,j['draft_id']);self.fail('not_found',self.svc().attempt,self.b,self.t,j['id'],{'expected_revision':1,'outcome':'simulated_success'})
    def test_pos_checkpoint(self):
        o=self.submit();self.transition(o['id'],'accepted');s=self.svc();key=self.issue('events:read','pos')['access_token'];items=s.pos(key)['items'];first,second=[i['event_id'] for i in items];self.fail('checkpoint_out_of_order',s.pos,key,{'expected_cursor':0,'event_seq':second});self.assertEqual(s.pos(key,{'expected_cursor':0,'event_seq':first})['cursor'],first);self.assertEqual(s.pos(key,{'expected_cursor':0,'event_seq':first})['cursor'],first);self.fail('stale_cursor',s.pos,key,{'expected_cursor':0,'event_seq':second});self.assertEqual(s.pos(key,{'expected_cursor':first,'event_seq':second})['cursor'],second);self.assertEqual(s.pos(key)['items'],[]);self.fail('pos_key_required',s.pos,self.issue('events:read')['access_token'])
    def test_domain_match_is_not_verification(self):
        s=self.svc();k=self.draft('domain','shop.example.com');x=s.challenge(self.b,self.t,k);self.assertFalse(x['verified']);self.fail('challenge_mismatch',s.challenge,self.b,self.t,x['id'],{'observed_value':'wrong'});self.fail('not_found',s.challenge,self.other_b,self.other_t,x['id'],{'observed_value':x['txt_value']});r=s.challenge(self.b,self.t,x['id'],{'observed_value':x['txt_value']});self.assertTrue(r['local_match']);self.assertFalse(r['dns_checked']);self.assertFalse(r['active']);self.fail('challenge_closed',s.challenge,self.b,self.t,x['id'],{'observed_value':x['txt_value']})
    def test_contracts_inactive(self):
        r=self.svc().contracts(self.b,self.t);self.assertFalse(r['external_sharing_enabled']);self.assertTrue(all(not x['enabled'] for x in r['contracts'].values()));self.fail('not_found',self.svc().contracts,self.b,self.other_t)
