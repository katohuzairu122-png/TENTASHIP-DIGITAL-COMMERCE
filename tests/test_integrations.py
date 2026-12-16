import unittest,secrets,json,tempfile,shutil
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import test_orders as base
from tcdc.integrations import Integrations,webhook_preview,verify_preview
from tcdc.identity import Fault,now
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.backup import snapshot,rehearse

class IntegrationTests(unittest.TestCase):
    replace=base.OrderTests.replace
    publish=base.OrderTests.publish
    line=base.OrderTests.line
    payload=base.OrderTests.payload
    submit=base.OrderTests.submit
    transition=base.OrderTests.transition
    def setUp(self):
        base.OrderTests.setUp(self);base.OrderTests.setup_orders(self)
        self.x=Integrations(self.cfg);self.t=self.ident.login('owner@example.test','password-12345','local')['access_token'];self.other_user=self.ident.register('other@example.test','password-12345','other')['id'];self.other_b=self.ident.create_business(self.other_user,'Other')['id'];self.other_t=self.ident.login('other@example.test','password-12345','other')['access_token']
    def fail(self,code,fn,*args):
        with self.assertRaises(Fault) as e:fn(*args)
        self.assertEqual(e.exception.code,code)
    def issue(self,scope='orders:read',kind='api',ttl=3600):return self.x.issue(self.b,self.t,{'label':'Test integration','kind':kind,'scope':scope,'ttl_seconds':ttl})
    def test_key_secret_and_scope(self):
        key=self.issue();token=key['access_token'];self.assertTrue(key['shown_once']);self.assertNotIn(token,json.dumps(self.x.overview(self.b,self.t)));self.assertNotIn('token_hash',json.dumps(self.x.overview(self.b,self.t)));self.fail('integration_scope_required',self.x.events,token);self.fail('integration_authentication_required',self.x.events,self.t);self.fail('authentication_required',self.x.overview,self.b,token)
        with connect(self.cfg.database) as c:self.assertNotEqual(c.execute('SELECT token_hash FROM integration_keys').fetchone()[0],token)
    def test_pos_order_minimal_and_tenant(self):
        o=self.submit();key=self.issue(kind='pos')['access_token'];d=self.x.orders(key,o['id']);self.assertEqual(d['lines'][0]['quantity'],1);self.assertFalse(d['settlement_verified']);self.assertNotIn('request_hash',d);self.assertNotIn(self.secret,json.dumps(d));other=self.x.issue(self.other_b,self.other_t,{'label':'Other','kind':'api','scope':'orders:read','ttl_seconds':60})['access_token'];self.fail('not_found',self.x.orders,other,o['id'])
    def test_event_cursor_and_history(self):
        o=self.submit();self.transition(o['id'],'accepted');key=self.issue('events:read')['access_token'];d=self.x.events(key);self.assertEqual([x['state'] for x in d['items']],['submitted','accepted']);self.assertEqual(d['next_cursor'],2);self.assertEqual(self.x.events(key,1)['items'][0]['cursor'],2);self.assertEqual(self.x.events(key,2)['items'],[]);self.fail('invalid_cursor',self.x.events,key,-1);self.fail('integration_scope_required',self.x.orders,key,o['id']);other=self.x.issue(self.other_b,self.other_t,{'label':'Other','kind':'api','scope':'events:read','ttl_seconds':60})['access_token'];self.assertEqual(self.x.events(other)['items'],[])
    def test_revoke_and_expire(self):
        k=self.issue('events:read');self.x.revoke(self.b,self.t,k['id']);self.fail('integration_authentication_required',self.x.events,k['access_token']);self.x.revoke(self.b,self.t,k['id']);k=self.issue('events:read');
        with connect(self.cfg.database) as c:c.execute('UPDATE integration_keys SET created_at=?,expires_at=? WHERE id=?',(now()-120,now()-60,k['id']))
        self.fail('integration_authentication_required',self.x.events,k['access_token'])
    def test_owner_only_and_cross_tenant(self):
        self.fail('not_found',self.x.overview,self.b,self.other_t);self.ident.grant(self.u,self.b,self.other_user,'manager',None);self.fail('forbidden',self.x.overview,self.b,self.other_t);self.fail('forbidden',self.x.issue,self.b,self.other_t,{'label':'x','kind':'api','scope':'events:read','ttl_seconds':60});k=self.issue();self.fail('not_found',self.x.revoke,self.other_b,self.other_t,k['id']);self.ident.logout(self.t);self.fail('authentication_required',self.x.overview,self.b,self.t)
    def test_draft_registry(self):
        for kind,target in [('domain','Shop.Example.com'),('website','www.example.com'),('webhook','Order notifications'),('loyalty','loyalty'),('studio','studio')]:
            d=self.x.draft(self.b,self.t,{'kind':kind,'target':target});self.assertFalse(d['active']);self.assertEqual(self.x.draft(self.b,self.t,{'kind':kind,'target':target})['id'],d['id'])
        v=self.x.overview(self.b,self.t);self.assertEqual(len(v['drafts']),5);self.assertFalse(v['cross_product_sharing_enabled']);self.assertFalse(v['external_delivery_enabled']);self.assertTrue(all(not x['verified'] for x in v['drafts']));self.x.remove_draft(self.b,self.t,v['drafts'][0]['id']);self.assertEqual(len(self.x.overview(self.b,self.t)['drafts']),4)
    def test_invalid_targets_and_scope(self):
        for kind,target in [('domain','https://example.com'),('domain','127.0.0.1'),('website','a.local'),('webhook','http://localhost'),('loyalty','other')]:
            with self.assertRaises(Fault):self.x.draft(self.b,self.t,{'kind':kind,'target':target})
        self.fail('invalid_key_request',self.issue,'orders:write');self.fail('invalid_key_request',self.issue,'orders:read','loyalty');self.fail('invalid_key_request',self.issue,'orders:read','api',86401)
    def test_concurrent_quota(self):
        for _ in range(9):self.issue()
        def create(_):
            try:self.issue();return 'ok'
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as p:self.assertEqual(sorted(p.map(create,[0,1])),['key_limit','ok'])
    def test_signature_contract(self):
        secret=secrets.token_bytes(32);p,s=webhook_preview({'type':'order.state','cursor':1},secret,1000);self.assertTrue(verify_preview(p,s,secret,1000));self.assertFalse(verify_preview(p+b'x',s,secret,1000));self.assertFalse(verify_preview(p,s,secret,1301));self.assertFalse(verify_preview(p,s,secrets.token_bytes(32),1000))
    def test_recovery_revokes_key(self):
        key=self.issue('events:read')['access_token']
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);snapshot(self.cfg,p/'snapshot');rehearse(self.cfg,p/'snapshot',p/'restored');
            with connect(p/'restored'/'rehearsal.sqlite3') as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM integration_keys WHERE revoked_at IS NULL').fetchone()[0],0)
        self.assertEqual(self.x.events(key)['items'],[])
