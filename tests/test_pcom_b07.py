import json,secrets,sqlite3,unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
import test_pcom_b05 as checkout_base
import test_pcom_b06 as service_base
from tcdc.pcom_operations import Operations
from tcdc.db import connect
from tcdc.identity import Fault
from tcdc.platform import Platform
from tcdc.licensing import Licensing
from tcdc.orders import Orders

class OperationsTests(unittest.TestCase):
    setUp=checkout_base.CheckoutTests.setUp
    seed=checkout_base.CheckoutTests.seed
    configure=checkout_base.CheckoutTests.configure
    review=checkout_base.CheckoutTests.review
    publish=checkout_base.CheckoutTests.publish
    fail=checkout_base.CheckoutTests.fail
    http=checkout_base.CheckoutTests.http
    ready=checkout_base.CheckoutTests.ready
    basket=checkout_base.CheckoutTests.basket
    payload=checkout_base.CheckoutTests.payload
    submit=checkout_base.CheckoutTests.submit
    def ops(self):return Operations(self.cfg)
    def assign(self,tier='display',revision=0):return self.ops().assign(self.op,self.b,{'tier':tier,'expected_revision':revision,'reason':'Synthetic assignment'})
    def test_operator_only_and_revision(self):
        s=self.ops();d={'tier':'personal','expected_revision':0,'reason':'Synthetic assignment'}
        self.fail('platform_authentication_required',s.assign,self.t,self.b,d)
        auditor=Platform(self.cfg).provision('Synthetic auditor','auditor',30)['access_token'];self.fail('platform_forbidden',s.assign,auditor,self.b,d)
        self.assertIsNone(s.merchant(self.t,self.b)['tier']);self.assertIsNone(self.assign('personal')['price']);self.fail('stale_revision',self.assign,'microbusiness',0);self.fail('unchanged_tier',self.assign,'personal',1)
        self.fail('not_found',s.merchant,self.vt,self.b)
    def test_listing_quota_and_downgrade(self):
        self.assign();k2=self.cat.create(self.u,self.b,{'name':'Second catalogue'})['id']
        for n in range(9):self.cat.entry(self.u,self.b,k2,{'name':str(n),'kind':'product'})
        self.fail('pcom_listing_limit',self.cat.entry,self.u,self.b,self.k,{'name':'Extra','kind':'product'});self.assign('personal',1);self.cat.entry(self.u,self.b,self.k,{'name':'Extra','kind':'product'});self.fail('existing_usage_exceeds_plan',self.assign,'display',2)
    def test_concurrent_listing_cap(self):
        self.assign()
        for n in range(8):self.cat.entry(self.u,self.b,self.k,{'name':str(n),'kind':'product'})
        def create(n):
            try:return self.cat.entry(self.u,self.b,self.k,{'name':str(n),'kind':'product'})['id']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:r=list(pool.map(create,[10,11]))
        self.assertEqual(r.count('pcom_listing_limit'),1);self.assertEqual(self.ops().merchant(self.t,self.b)['listings_used'],10)
    def test_entitlement_intersection_and_growth(self):
        self.ready();self.assign('personal');d=self.payload();original,_=self.submit(d);before=self.s.merchant(self.t,self.b);p=self.p.merchant(self.t,self.b);next=self.p.merchant(self.t,self.b,p['classification']|{'workspace':'business','expected_revision':p['revision']});self.assertEqual(next['local_capabilities'],p['local_capabilities']);self.assertEqual(self.s.merchant(self.t,self.b)['path'],before['path']);self.assertEqual(self.s.merchant(self.t,self.b)['alias_path'],before['alias_path']);self.assertEqual(self.ops().merchant(self.t,self.b)['tier'],'personal');self.assertEqual(self.orders.merchant(self.u,self.b,original['id'])['id'],original['id']);self.assertEqual(self.http(before['path'])[0],200)
        self.assign('display',1);self.fail('pcom_orders_disabled',self.orders.merchant,self.u,self.b,original['id'],{'state':'accepted','expected_revision':1});self.assertEqual(self.http(before['path'])[0],200);self.assertEqual(self.orders.guest(original['id'],d['request_token'])['state'],'submitted')
    def test_alerts_atomic_replay_private(self):
        self.ready();d=self.payload('delivery');r,_=self.submit(d);self.submit(d);s=self.ops();inbox=s.inbox(self.t,self.b);self.assertEqual(inbox['unread'],1);a=inbox['items'][0];self.assertEqual(a['state'],'submitted');self.assertNotIn('Synthetic destination',str(inbox));self.assertNotIn('source_key',str(inbox));self.assertEqual(s.inbox(self.t,self.b,{'id':a['id']})['unread'],0);self.assertEqual(s.inbox(self.t,self.b,{'id':a['id']})['unread'],0);self.assertEqual(s.inbox(self.vt,self.other)['items'],[]);self.fail('not_found',s.inbox,self.vt,self.other,{'id':a['id']});self.fail('not_found',s.guest,secrets.token_hex(32),'orders',r['id']);self.assertEqual(s.guest(d['request_token'],'orders',r['id'])['items'][0]['id'],a['id'])
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM pcom_alerts')
    def test_fulfilment_alerts(self):
        self.ready();d=self.payload('delivery');r,_=self.submit(d);o=r['id']
        for state in ('accepted','in_progress','ready'):r=self.orders.merchant(self.u,self.b,o,{'state':state,'expected_revision':r['revision']})
        for n,state in enumerate(('ready','dispatched','completed'),1):self.svc.merchant(self.t,self.b,o,{'state':state,'expected_revision':n})
        alerts=self.ops().guest(d['request_token'],'orders',o)['items'];self.assertEqual(len(alerts),7);self.assertEqual({a['state'] for a in alerts if a['kind']=='fulfilment'},{'ready','dispatched','completed'})
    def test_http_access(self):
        self.ready();d=self.payload();r,_=self.submit(d);path=f'/api/v1/businesses/{self.b}/pcom/alerts';guest=f'/api/v1/public/orders/{r["id"]}/alerts';tier=f'/api/v1/platform/pcom/{self.b}/entitlements'
        self.assertEqual(self.http(path)[0],401);self.assertEqual(self.http(path,token=self.vt)[0],404);self.assertEqual(self.http(path,token=self.t)[0],200);self.assertEqual(self.http(guest,token=d['request_token'])[0],200);self.assertEqual(self.http(guest)[0],404);self.assertEqual(self.http(tier,'PUT',{'tier':'personal','expected_revision':0,'reason':'Synthetic'},self.op)[0],200);self.assertEqual(self.http(tier,'PUT',{'tier':'microbusiness','expected_revision':1,'reason':'Synthetic'},self.t)[0],401)
    def test_existing_licence_not_bypassed(self):
        self.ready();self.assign('personal');lic=Licensing(self.cfg.database);lic.change(self.b,'issue',0,'operator','synthetic','starter',30);lic.change(self.b,'suspend',1,'operator','synthetic');self.fail('licence_inactive',self.cat.entry,self.u,self.b,self.k,{'name':'Extra','kind':'product'})

class ReminderTests(unittest.TestCase):
    setUp=service_base.ServiceTests.setUp
    seed=service_base.ServiceTests.seed
    configure=service_base.ServiceTests.configure
    review=service_base.ServiceTests.review
    publish=service_base.ServiceTests.publish
    fail=service_base.ServiceTests.fail
    http=service_base.ServiceTests.http
    ready=service_base.ServiceTests.ready
    submit=service_base.ServiceTests.submit
    confirm=service_base.ServiceTests.confirm
    def test_reminder_due_and_cancelled(self):
        self.ready();a=self.confirm(self.submit());s=Operations(self.cfg);self.assertNotIn('reminder',[x['kind'] for x in s.inbox(self.t,self.b)['items']]);
        with patch('tcdc.pcom_operations.now',return_value=self.start-1800):self.assertIn('reminder',[x['kind'] for x in s.inbox(self.t,self.b)['items']])
        self.req.merchant(self.u,self.b,a['id'],{'action':'cancel','expected_revision':a['revision']})
        with patch('tcdc.pcom_operations.now',return_value=self.start-1800):self.assertNotIn('reminder',[x['kind'] for x in s.inbox(self.t,self.b)['items']])
    def test_rollback_notification_and_plan(self):
        self.ready();s=Operations(self.cfg);a=self.submit();before=len(s.inbox(self.t,self.b)['items']);
        from tcdc.identity import write
        with self.assertRaises(RuntimeError):
            with write(self.cfg.database) as c:
                c.execute("INSERT INTO commercial_request_events(business_id,request_id,actor_id,state,details,created_at) VALUES (?,?,NULL,'confirmed','{}',1)",(self.b,a['id']));raise RuntimeError('injected failure')
        self.assertEqual(len(s.inbox(self.t,self.b)['items']),before)
