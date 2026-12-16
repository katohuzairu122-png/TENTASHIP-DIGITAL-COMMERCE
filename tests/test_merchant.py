import io, json, secrets, unittest
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
import test_commerce as baseline
from tcdc.app import create_app
from tcdc.identity import Identity, Fault, now
from tcdc.merchant import overview
from tcdc.inventory import Inventory
from tcdc.orders import Orders
from tcdc.requests import Requests
from tcdc.finance import Finance
from tcdc.db import connect

class MerchantTests(unittest.TestCase):
    setUp=baseline.CommerceTests.setUp
    replace=baseline.CommerceTests.replace
    publish=baseline.CommerceTests.publish
    line=baseline.CommerceTests.line
    def get(self,u=None,b=None):return overview(self.cfg.database,u or self.u,b or self.b)
    def identity(self):return Identity(self.cfg.database)
    def branch(self):return self.identity().create_branch(self.u,self.b,'Main','UTC')['id']
    def stock(self,branch):return Inventory(self.cfg.database).create(self.u,self.b,branch,{'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'blue','on_hand':5,'threshold':2})['item_id']
    def other_user(self):return self.identity().register('other@test.example','password-12345','other')['id']
    def test_empty_counts(self):
        d=self.get();self.assertEqual((d['catalogues'],d['published_catalogues'],d['branches'],d['memberships']),(1,1,0,1));self.assertEqual(d['attention'],{'new_orders':0,'new_requests':0,'low_stock':0});self.assertFalse(d['live_payments'])
    def test_cross_tenant(self):
        v=self.other_user();b=self.identity().create_business(v,'Foreign')['id'];self.assertEqual(self.get(v,b)['catalogues'],0)
        with self.assertRaises(Fault) as e:self.get(v,self.b)
        self.assertEqual(e.exception.status,404)
    def test_role_limits_and_revocation(self):
        v=self.other_user();i=self.identity();branch=self.branch();i.grant(self.u,self.b,v,'staff',branch)
        with self.assertRaises(Fault) as e:self.get(v)
        self.assertEqual(e.exception.status,403);i.grant(self.u,self.b,v,'manager',None);self.assertEqual(self.get(v)['role'],'manager');i.revoke(self.u,self.b,v)
        with self.assertRaises(Fault) as e:self.get(v)
        self.assertEqual(e.exception.status,404)
    def test_stock_alert_accounts_for_expiry(self):
        branch=self.branch();item=self.stock(branch);self.assertEqual(self.get()['inventory'],{'tracked':1,'low_stock':0});h=Inventory(self.cfg.database).reserve(self.u,self.b,branch,item,{'request_key':'hold','quantity':3,'ttl_seconds':60});self.assertEqual(self.get()['attention']['low_stock'],1)
        with patch('tcdc.merchant.now',return_value=now()+61):self.assertEqual(self.get()['attention']['low_stock'],0)
    def test_order_and_request_counts(self):
        branch=self.branch();o=Orders(self.cfg);o.settings(self.u,self.b,self.k,{'enabled':True});a=o.submit('store',self.k,{'request_token':secrets.token_hex(32),'version':1,'lines':[self.line()]},'local')[0];r=Requests(self.cfg);r.settings(self.u,self.b,self.k,{'kind':'quote','enabled':True});r.submit('store',self.k,{'request_token':secrets.token_hex(32),'version':1,'kind':'quote','branch_id':branch,'details':{'entry_id':self.e,'quantity':12,'requirements':'Custom order'}},'local');d=self.get();self.assertEqual(d['attention']['new_orders'],1);self.assertEqual(d['attention']['new_requests'],1);o.merchant(self.u,self.b,a['id'],{'state':'accepted','expected_revision':1});self.assertEqual(self.get()['orders'],{'accepted':1});self.assertEqual(self.get()['attention']['new_orders'],0)
        Finance(self.cfg).merchant(self.u,self.b,a['id'],{'action':'offline_receipt','amount_minor':500,'currency':'KWD','request_key':secrets.token_hex(32)});self.assertEqual(self.get()['finance_event_counts'],[{'currency':'KWD','event_kind':'offline_receipt','event_count':1}])
    def test_no_mutations_or_private_keys(self):
        with connect(self.cfg.database) as c:before=c.total_changes;count=c.execute('SELECT COUNT(*) FROM identity_audit').fetchone()[0]
        d=self.get();self.assertNotIn('request_hash',json.dumps(d));self.assertNotIn('email',json.dumps(d));self.assertNotIn('token',json.dumps(d));self.assertEqual(d['notification_mode'],'manual_refresh_only')
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM identity_audit').fetchone()[0],count)
    def test_routes(self):
        auth=self.identity().login('owner@example.test','password-12345','local')['access_token'];path='/api/v1/businesses/'+self.b+'/overview'
        def req(p,method='GET',token=None):
            env={};setup_testing_defaults(env);env.update(PATH_INFO=p,REQUEST_METHOD=method)
            if token:env['HTTP_AUTHORIZATION']='Bearer '+token
            out=[];raw=b''.join(create_app(self.cfg)(env,lambda s,h:out.extend([s,dict(h)]))).decode();return int(out[0].split()[0]),out[1],raw
        self.assertEqual(req(path)[0],401);self.assertEqual(req(path,'POST',auth)[0],405);code,h,raw=req(path,token=auth);self.assertEqual(code,200);self.assertEqual(h['Cache-Control'],'no-store');self.assertEqual(json.loads(raw)['business_id'],self.b);self.assertIn('Business management console',req('/merchant')[2]);self.assertIn('javascript',req('/assets/merchant.js')[1]['Content-Type']);self.assertIn('text/css',req('/assets/merchant.css')[1]['Content-Type'])
