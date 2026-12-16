import json, secrets, unittest
from datetime import datetime, timezone
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
import test_orders as base
from tcdc.analytics import report
from tcdc.identity import Identity, Fault, now
from tcdc.inventory import Inventory
from tcdc.finance import Finance
from tcdc.qr import QR
from tcdc.db import connect
from tcdc.app import create_app

class AnalyticsTests(unittest.TestCase):
    setUp=base.OrderTests.setUp
    replace=base.OrderTests.replace
    publish=base.OrderTests.publish
    line=base.OrderTests.line
    setup_orders=base.OrderTests.setup_orders
    payload=base.OrderTests.payload
    submit=base.OrderTests.submit
    transition=base.OrderTests.transition
    fail=base.OrderTests.fail
    def report(self,days=30,u=None,b=None):return report(self.cfg.database,u or self.u,b or self.b,days)
    def test_empty(self):
        r=self.report();self.assertEqual(len(r['qr']['daily']),30);self.assertEqual(r['qr']['requests'],0);self.assertEqual(r['products']['top_requested'],[]);self.assertIsNone(r['order_cohort']['progressed_share_basis_points']);self.assertIsNone(r['visitor_conversion_rate']);self.assertIsNone(r['verified_revenue']);self.assertFalse(r['ai_provider_enabled']);self.assertEqual(r['recommendations'],[])
    def test_period_and_qr(self):
        q=QR(self.cfg.database);qid=q.create(self.u,self.b,{'catalogue_id':self.k,'kind':'business','label':'Entrance'})['id'];q.resolve(qid,True);q.resolve(qid,True)
        with connect(self.cfg.database) as c:c.execute('INSERT INTO qr_daily_scans VALUES (?,?,?,?)',(self.b,qid,'2000-01-01',99))
        r=self.report(7);self.assertEqual(r['qr']['requests'],2);self.assertEqual(len(r['qr']['daily']),7);self.assertEqual(r['qr']['top_destinations'][0]['label'],'Entrance');self.assertEqual(r['recommendations'][0]['rule'],'qr_journey_review');self.assertIsNone(r['qr']['unique_visitors'])
    def test_order_cohort_and_popularity(self):
        self.setup_orders();a=self.submit(2);b=self.submit(3,secrets.token_hex(32));self.transition(a['id'],'accepted');self.transition(b['id'],'rejected');r=self.report();self.assertEqual(r['order_cohort']['submitted_orders'],2);self.assertEqual(r['order_cohort']['progressed_share_basis_points'],5000);self.assertEqual(r['products']['top_requested'][0]['units'],5);self.assertEqual(r['products']['top_fulfilled'],[]);self.assertEqual(r['fulfilled_order_values'],[])
    def test_fulfilled_and_finance_separate(self):
        self.setup_orders();o=self.submit(2);self.transition(o['id'],'accepted');f=Finance(self.cfg);f.merchant(self.u,self.b,o['id'],{'action':'offline_receipt','amount_minor':4000,'currency':'KWD','request_key':secrets.token_hex(32)})
        for rev,state in [(2,'in_progress'),(3,'ready'),(4,'fulfilled')]:self.transition(o['id'],state,rev)
        f.merchant(self.u,self.b,o['id'],{'action':'offline_refund','amount_minor':1000,'currency':'KWD','request_key':secrets.token_hex(32)})
        r=self.report();self.assertEqual(r['products']['top_fulfilled'][0]['units'],2);self.assertEqual(r['fulfilled_order_values'],[{'currency':'KWD','subtotal_minor':28000,'orders':1}]);self.assertEqual(r['offline_finance'],[{'currency':'KWD','declared_receipts_minor':4000,'declared_refunds_minor':1000,'net_declared_minor':3000}])
    def test_multiple_currencies(self):
        self.setup_orders();a=self.submit();b=self.s.submit('store',self.k,{'version':1,'request_token':secrets.token_hex(32),'lines':[self.line(self.other,None,2)]},'test')[0]
        for o in [a,b]:
            for rev,state in enumerate(['accepted','in_progress','ready','fulfilled'],1):self.transition(o['id'],state,rev)
        r=self.report();self.assertEqual({x['currency']:x['subtotal_minor'] for x in r['fulfilled_order_values']},{'KWD':14000,'USD':5000})
    def test_stock_holds_expiry(self):
        self.setup_orders();inv=Inventory(self.cfg.database);item=inv.create(self.u,self.b,self.branch,{'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'blue','on_hand':5,'threshold':2})['item_id'];inv.reserve(self.u,self.b,self.branch,item,{'request_key':'hold','quantity':3,'ttl_seconds':60});r=self.report();self.assertEqual(r['inventory_now']['low_stock'],1);self.assertEqual(r['inventory_now']['low_stock_records'][0]['available'],2);self.assertEqual(r['recommendations'][0]['rule'],'low_stock_review')
        with patch('tcdc.analytics.now',return_value=now()+61):self.assertEqual(self.report()['inventory_now']['low_stock'],0)
    def test_tenant_permissions(self):
        self.setup_orders();self.submit();i=self.ident;u=i.register('other@test.example','password-12345','other')['id'];b=i.create_business(u,'Other')['id'];self.assertEqual(self.report(u=u,b=b)['order_cohort']['submitted_orders'],0);self.fail(404,self.report,30,u,self.b);i.grant(self.u,self.b,u,'staff',self.branch);self.fail(403,self.report,30,u,self.b);i.grant(self.u,self.b,u,'manager',None);self.assertEqual(self.report(u=u)['order_cohort']['submitted_orders'],1);i.revoke(self.u,self.b,u);self.fail(404,self.report,30,u,self.b)
    def test_historical_name_and_privacy(self):
        self.setup_orders();self.submit();self.replace(self.e,{**self.detail,'description':'Changed'});self.publish();r=self.report();self.assertEqual(r['products']['top_requested'][0]['name'],'Shirt');raw=json.dumps(r);self.assertNotIn(self.secret,raw);self.assertNotIn('request_hash',raw);self.assertNotIn('owner@example.test',raw)
    def test_invalid_periods(self):
        for x in (0,31,True,'30',-1,91):self.fail(400,self.report,x)
    def test_routes(self):
        auth=Identity(self.cfg.database).login('owner@example.test','password-12345','test')['access_token'];path='/api/v1/businesses/'+self.b+'/analytics'
        def req(query='',method='GET',token=auth):
            env={};setup_testing_defaults(env);env.update(PATH_INFO=path,QUERY_STRING=query,REQUEST_METHOD=method)
            if token:env['HTTP_AUTHORIZATION']='Bearer '+token
            out=[];raw=b''.join(create_app(self.cfg)(env,lambda s,h:out.extend([s,dict(h)])));return int(out[0].split()[0]),out[1],json.loads(raw)
        self.assertEqual(req(token=None)[0],401);self.assertEqual(req(method='POST')[0],405);self.assertEqual(req('days=7')[2]['period']['days'],7);self.assertEqual(req()[1]['Cache-Control'],'no-store')
        for q in ('days=8','days=7&days=30','days=','other=7'):self.assertEqual(req(q)[0],400)
