try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import unittest, secrets, sqlite3, shutil, json, io
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from wsgiref.util import setup_testing_defaults
from tcdc.platform import Platform
from tcdc.identity import Identity, Fault
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.app import create_app
import test_commerce as base

class PlatformTests(unittest.TestCase):
    replace=base.CommerceTests.replace
    publish=base.CommerceTests.publish
    line=base.CommerceTests.line
    def setUp(self):
        base.CommerceTests.setUp(self);self.p=Platform(self.cfg);self.operator=self.p.provision('Operator','operator',60);self.auditor=self.p.provision('Auditor','auditor',60);self.key=self.operator['access_token'];self.view=self.auditor['access_token']
    def fail(self,code,fn,*args,**kw):
        with self.assertRaises(Fault) as x:fn(*args,**kw)
        self.assertEqual(x.exception.code,code)
    def controls(self,rev=0,orders=True,requests=False,key=None):return self.p.change(key or self.key,'controls',{'expected_revision':rev,'orders_paused':orders,'requests_paused':requests,'reason':'Synthetic pause'})
    def gov(self,b,state,rev=0):return self.p.change(self.key,'businesses',{'state':state,'expected_revision':rev,'reason':'Synthetic review'},b)
    def test_separate_authority(self):
        self.fail('platform_authentication_required',self.p.read,None,'overview');self.fail('platform_authentication_required',self.p.read,'merchant-token','overview');self.fail('authentication_required',Identity(self.cfg.database).authenticate,self.key);self.fail('platform_forbidden',self.controls,key=self.view);self.assertEqual(self.p.read(self.view,'overview')['actor']['role'],'auditor')
    def test_token_revocation_and_expiry(self):
        with patch('tcdc.platform.now',return_value=self.operator['expires_at']):self.fail('platform_authentication_required',self.p.read,self.key,'overview')
        self.p.revoke(self.operator['id']);self.fail('platform_authentication_required',self.p.read,self.key,'overview');self.fail('platform_authentication_required',self.controls)
        with connect(self.cfg.database) as c:self.assertNotIn(self.key,str(tuple(c.execute('SELECT * FROM platform_credentials WHERE id=?',(self.operator['id'],)).fetchone())))
    def test_platform_pause_order_continuity(self):
        o=Orders(self.cfg);o.settings(self.u,self.b,self.k,{'enabled':True});d={'request_token':secrets.token_hex(32),'version':1,'lines':[self.line()]};order=o.submit('store',self.k,d,'local')[0];self.controls();self.assertFalse(o.settings(self.u,self.b,self.k)['enabled']);self.fail('platform_commerce_paused',o.submit,'store',self.k,{**d,'request_token':secrets.token_hex(32)},'local');self.assertEqual(o.submit('store',self.k,d,'local')[0]['id'],order['id']);self.assertEqual(o.merchant(self.u,self.b,order['id'],{'state':'accepted','expected_revision':1})['state'],'accepted');self.assertEqual(self.cat.public(self.k)['version'],1);self.controls(1,False);self.assertTrue(o.settings(self.u,self.b,self.k)['enabled'])
    def test_request_pause_and_business_scope(self):
        r=Requests(self.cfg);o=Orders(self.cfg);r.settings(self.u,self.b,self.k,{'kind':'quote','enabled':True});o.settings(self.u,self.b,self.k,{'enabled':True});self.controls(0,False,True);self.assertEqual(r.discover('store',self.k)['modes'],[]);self.assertTrue(o.settings(self.u,self.b,self.k)['enabled']);self.controls(1,False,False);other=Identity(self.cfg.database).create_business(self.u,'Other')['id'];self.gov(self.b,'review');self.assertTrue(o.settings(self.u,self.b,self.k)['enabled']);self.gov(self.b,'paused',1);self.assertFalse(o.settings(self.u,self.b,self.k)['enabled']);self.assertEqual(r.discover('store',self.k)['modes'],[]);self.assertEqual(next(x for x in self.p.read(self.key,'businesses')['items'] if x['id']==other)['governance_state'],'normal');self.gov(self.b,'normal',2);self.assertTrue(o.settings(self.u,self.b,self.k)['enabled'])
    def test_revision_and_race(self):
        def task(n):
            try:self.controls();return 'ok'
            except Fault as ex:return ex.code
        with ThreadPoolExecutor(2) as e:self.assertEqual(sorted(e.map(task,[1,2])),['ok','stale_revision'])
        self.fail('invalid_controls',self.p.change,self.key,'controls',{'reason':'test','expected_revision':1,'orders_paused':1,'requests_paused':False});self.fail('stale_revision',self.controls,0)
    def test_incident_lifecycle_audit(self):
        d=self.p.change(self.key,'incidents',{'title':'Synthetic outage','severity':'high','reason':'Test'});self.p.change(self.key,'incidents',{'expected_revision':1,'reason':'Resolved'},d['id']);self.fail('transition_not_allowed',self.p.change,self.key,'incidents',{'expected_revision':2,'reason':'Again'},d['id']);self.assertEqual(self.p.read(self.view,'incidents')['items'][0]['state'],'resolved');events=self.p.read(self.key,'audit')['items'];self.assertEqual([e['action'] for e in events[:2]],['incident.resolve','incident.open']);self.assertEqual(events[0]['actor'],self.operator['id']);
        with connect(self.cfg.database) as c:
            for stmt in ['DELETE FROM platform_events',"UPDATE platform_events SET reason='x'"]:
                with self.assertRaises(sqlite3.IntegrityError):c.execute(stmt)
    def test_overview_minimal_and_cost_unknown(self):
        o=self.p.read(self.view,'overview');self.assertEqual(o['counts']['businesses'],1);self.assertEqual(o['counts']['migrations'],MIGRATION_COUNT);self.assertIsNone(o['provider_costs']);self.assertGreater(o['database_bytes'],0);self.assertNotIn('password_hash',str(self.p.read(self.key,'businesses')));self.assertNotIn('token_hash',str(o))
    def test_api_access(self):
        def call(path,token=None,body=None):
            e={};setup_testing_defaults(e);raw=json.dumps(body).encode() if body is not None else b'';e.update(PATH_INFO=path,REQUEST_METHOD='POST' if body is not None else 'GET',HTTP_AUTHORIZATION='Bearer '+(token or ''),CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)));e['wsgi.input']=io.BytesIO(raw);r=[];data=b''.join(create_app(self.cfg)(e,lambda s,h:r.append(s)));return r[0],data
        self.assertEqual(call('/api/v1/platform/overview')[0],'401 Unauthorized');self.assertEqual(call('/api/v1/platform/overview',self.key)[0],'200 OK');self.assertEqual(call('/api/v1/platform/controls',self.view,{'reason':'test','expected_revision':0,'orders_paused':True,'requests_paused':False})[0],'403 Forbidden');self.assertEqual(call('/platform')[0],'200 OK');self.assertEqual(call('/assets/platform.js')[0],'200 OK')
    def test_migration_preserves_tenant(self):
        p=self.cfg.root/'old';p.mkdir();[shutil.copy(f,p) for f in MIGRATIONS.glob('*.sql') if f.name<'0012'];db=self.cfg.root/'old.sqlite';migrate(db,p);i=Identity(db);u=i.register('old@sample.test','password-12345','test')['id'];b=i.create_business(u,'Existing')['id'];migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Existing');self.assertEqual(c.execute('SELECT orders_paused FROM platform_controls').fetchone()[0],0)
