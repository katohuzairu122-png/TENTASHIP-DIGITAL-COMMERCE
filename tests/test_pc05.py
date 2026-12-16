import json,secrets,unittest
from datetime import datetime,timezone
from concurrent.futures import ThreadPoolExecutor
from tcdc.operations import Operations,booking_guard
from tcdc.orders import Orders
from tcdc.transactions import Transactions
from tcdc.identity import Identity,Fault,now
from tcdc.db import connect
from tcdc.products import Products
import test_orders as ob
import test_requests as rb
import test_commerce as cb

class OrderOperationsTests(unittest.TestCase):
    setUp=ob.OrderTests.setUp; replace=ob.OrderTests.replace; publish=ob.OrderTests.publish; line=ob.OrderTests.line; setup_orders=ob.OrderTests.setup_orders; payload=ob.OrderTests.payload; submit=ob.OrderTests.submit; transition=ob.OrderTests.transition; fail=ob.OrderTests.fail
    request=cb.CommerceTests.request
    def rule(self,min_qty=4,pack=2,rev=0):
        return Operations(self.cfg.database).quantity(self.u,self.b,self.k,self.e,{'expected_revision':rev,'minimum':min_qty,'multiple':pack})
    def test_quantity_quote_and_submit(self):
        self.setup_orders();self.rule();self.assertEqual(self.request(self.url,'POST',{'version':1,'lines':[self.line(n=3)]})[0],409);self.assertIn('Minimum 4 units',self.request('/commerce/store/'+self.k)[2]);self.fail(409,self.submit,5);o=self.submit(4);self.assertEqual(o['estimate']['lines'][0]['quantity'],4);self.assertEqual(self.submit(4)['id'],o['id'])
    def test_pending_accept_and_amend(self):
        self.setup_orders();o=self.submit();self.rule();self.fail(409,self.transition,o['id'],'accepted',1,self.branch);tx=Transactions(self.cfg);self.fail(409,tx.amend,o['id'],self.secret,{'expected_revision':1,'version':1,'lines':[self.line(n=3)]});v=tx.amend(o['id'],self.secret,{'expected_revision':1,'version':1,'lines':[self.line(n=4)]});self.assertEqual(self.transition(o['id'],'accepted',v['revision'],self.branch)['state'],'accepted')
    def test_concurrent_rule_updates(self):
        self.rule()
        def run(n):
            try:self.rule(n,2,1);return 200
            except Fault as e:return e.status
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(run,[6,8])),[200,409])
    def test_barcode_stale_and_tenant(self):
        self.setup_orders();svc=Operations(self.cfg.database);data={'expected_revision':0,'catalogue_id':self.k,'entry_id':self.e,'variant_sku':'blue'};code='001234567890';v=svc.barcode(self.u,self.b,code,data);self.assertEqual(v['options'],{'colour':'blue'});self.assertEqual(svc.barcode(self.u,self.b,code)['code'],code);self.fail(409,svc.barcode,self.u,self.b,code,data)
        other=self.ident.register('other@test.example','password-12345','other')['id'];b=self.ident.create_business(other,'Other')['id'];self.fail(404,svc.barcode,other,b,code);self.fail(404,svc.barcode,other,b,code,data);self.ident.grant(self.u,self.b,other,'staff',self.branch);self.fail(403,svc.barcode,other,self.b,code)
        changed={**self.detail,'variants':[{'sku':'blue','options':{'Colour':'Green'}}]};self.replace(self.e,changed);self.fail(409,svc.barcode,self.u,self.b,code)
    def test_hospitality_queue(self):
        self.setup_orders();svc=Operations(self.cfg.database);k=self.cat.create(self.u,self.b,{'name':'Cafe','industry':'restaurant'})['id'];e=self.cat.entry(self.u,self.b,k,{'name':'Coffee','kind':'product'})['id'];Products(self.cfg.database).replace(self.u,self.b,k,e,{'expected_revision':self.cat.detail(self.u,self.b,k)['revision'],'details':{'price':{'currency':'KWD','amount_minor':1000}}});self.cat.publish(self.u,self.b,k,{'expected_revision':self.cat.detail(self.u,self.b,k)['revision']});self.s.settings(self.u,self.b,k,{'enabled':True});o=self.s.submit('store',k,{'request_token':secrets.token_hex(32),'version':1,'lines':[{'entry_id':e,'variant_sku':None,'quantity':2}]},'test')[0];self.assertFalse(svc.queue(self.u,self.b,self.branch)['items']);self.transition(o['id'],'accepted',1,self.branch);v=svc.queue(self.u,self.b,self.branch);self.assertEqual(v['items'][0]['lines'][0]['name'],'Coffee');self.assertNotIn('request_hash',str(v));other=self.ident.create_branch(self.u,self.b,'Other','UTC')['id'];self.assertFalse(svc.queue(self.u,self.b,other)['items']);self.transition(o['id'],'in_progress',2);self.transition(o['id'],'ready',3);self.transition(o['id'],'fulfilled',4);self.assertFalse(svc.queue(self.u,self.b,self.branch)['items'])

class RequestOperationsTests(unittest.TestCase):
    setUp=rb.RequestTests.setUp; replace=rb.RequestTests.replace; publish=rb.RequestTests.publish; enable=rb.RequestTests.enable; p=rb.RequestTests.p; submit=rb.RequestTests.submit; action=rb.RequestTests.action; fail=rb.RequestTests.fail; stock=rb.RequestTests.stock; book=rb.RequestTests.book; offer=rb.RequestTests.offer
    def test_reservation_and_quote_quantity(self):
        svc=Operations(self.cfg.database);self.enable('product');self.enable('quote');r=self.submit();svc.quantity(self.u,self.b,self.k,self.e,{'minimum':4,'multiple':2,'expected_revision':0});self.fail(409,self.action,r,'confirm',ttl_seconds=600);self.fail(409,self.submit,self.p('quote',{'entry_id':self.e,'quantity':5,'requirements':'test'},secrets.token_hex(32)));q=self.submit(self.p('quote',{'entry_id':self.e,'quantity':1000,'requirements':'test'},secrets.token_hex(32)));self.assertEqual(self.offer(q)['state'],'offered');self.assertEqual(self.s.discover('store',self.k)['entries'][0]['quantity_rule'],{'minimum':4,'multiple':2} if self.s.discover('store',self.k)['entries'][0]['id']==self.e else {'minimum':1,'multiple':1})
    def test_booking_duration_and_window(self):
        d=self.book();rid=d['details']['resource_id'];svc=Operations(self.cfg.database);rule={'expected_revision':0,'min_minutes':30,'max_minutes':120,'windows':[{'day':i,'start_minute':0,'end_minute':1440} for i in range(7)]};svc.booking(self.u,self.b,rid,rule);r=self.submit(d);self.assertEqual(self.action(r,'confirm')['state'],'confirmed');self.fail(409,self.submit,{**d,'request_token':secrets.token_hex(32),'details':{**d['details'],'ends_at':d['details']['starts_at']+60}});v=svc.booking(self.u,self.b,rid,{**rule,'expected_revision':1,'windows':[]});self.assertEqual(v['revision'],2);self.fail(409,self.submit,{**d,'request_token':secrets.token_hex(32)});self.assertEqual(self.s.merchant(self.u,self.b,r['id'])['state'],'confirmed');self.assertEqual(self.s.discover('store',self.k)['resources'][0]['booking_rule']['windows'],[])
    def test_booking_confirmation_rechecks_policy(self):
        d=self.book('table');r=self.submit(d);svc=Operations(self.cfg.database);svc.booking(self.u,self.b,d['details']['resource_id'],{'expected_revision':0,'min_minutes':1,'max_minutes':120,'windows':[]});self.fail(409,self.action,r,'confirm');self.assertEqual(self.s.merchant(self.u,self.b,r['id'])['state'],'submitted')
    def test_multi_day_room_window(self):
        d=self.book('room');rid=d['details']['resource_id'];svc=Operations(self.cfg.database);svc.booking(self.u,self.b,rid,{'expected_revision':0,'min_minutes':1,'max_minutes':2880,'windows':[{'day':0,'start_minute':1200,'end_minute':1440},{'day':1,'start_minute':0,'end_minute':720}]});start=int(datetime(2026,12,21,22,tzinfo=timezone.utc).timestamp());end=start+12*3600
        with connect(self.cfg.database) as c:
            booking_guard(c,self.b,rid,start,end);self.fail(409,booking_guard,c,self.b,rid,start,end+3*3600)
    def test_invalid_windows_and_cross_tenant(self):
        d=self.book();rid=d['details']['resource_id'];svc=Operations(self.cfg.database);rule={'expected_revision':0,'min_minutes':1,'max_minutes':120,'windows':[{'day':1,'start_minute':100,'end_minute':200},{'day':1,'start_minute':150,'end_minute':250}]};self.fail(400,svc.booking,self.u,self.b,rid,rule);u=self.i.register('other@test.example','password-12345','other')['id'];b=self.i.create_business(u,'Other')['id'];self.fail(404,svc.booking,u,b,rid,{**rule,'windows':[]})
    def test_conversion_rechecks_quantity(self):
        self.enable('product');Orders(self.cfg).settings(self.u,self.b,self.k,{'enabled':True});self.stock(8);r=self.submit();r=self.action(r,'confirm',ttl_seconds=600);tx=Transactions(self.cfg);v=tx.authorize(r['id'],self.secret);t=v['estimate']['totals'][0];tx.authorize(r['id'],self.secret,{'expected_revision':r['revision'],'amount_minor':t['amount_minor'],'currency':t['currency']});Operations(self.cfg.database).quantity(self.u,self.b,self.k,self.e,{'minimum':4,'multiple':2,'expected_revision':0});self.fail(409,tx.convert,self.u,self.b,r['id'],{'expected_revision':r['revision']});self.assertEqual(self.s.guest(r['id'],self.secret)['hold']['state'],'held')
