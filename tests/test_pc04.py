import unittest,secrets,json,sqlite3
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from tcdc.transactions import Transactions
from tcdc.orders import Orders
from tcdc.finance import Finance
from tcdc.identity import Fault,now
from tcdc.inventory import Inventory
from tcdc.db import connect
import test_orders as ob
import test_requests as rb

class TransactionTests(unittest.TestCase):
    setUp=ob.OrderTests.setUp; replace=ob.OrderTests.replace; publish=ob.OrderTests.publish; line=ob.OrderTests.line
    setup_orders=ob.OrderTests.setup_orders; payload=ob.OrderTests.payload; submit=ob.OrderTests.submit; transition=ob.OrderTests.transition; fail=ob.OrderTests.fail; stock=ob.OrderTests.stock
    def init(self):
        self.setup_orders(); self.tx=Transactions(self.cfg); self.inv=Inventory(self.cfg.database); self.i=self.stock(5)
    def test_amend(self):
        self.init(); o=self.submit(); d={'expected_revision':1,'version':1,'lines':[self.line(n=2)]};self.fail(404,self.tx.amend,o['id'],secrets.token_hex(32),d); v=self.tx.amend(o['id'],self.secret,d); self.assertEqual(v['estimate']['lines'][0]['quantity'],2);self.assertEqual(v['revision'],2);self.fail(409,self.tx.amend,o['id'],self.secret,d); self.assertEqual(self.submit()['revision'],2)
        self.transition(o['id'],'accepted',2,self.branch);self.fail(409,self.tx.amend,o['id'],self.secret,{**d,'expected_revision':3});self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.i)['on_hand'],3)
        with connect(self.cfg.database) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM order_amendments').fetchone()[0],1)
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM order_amendments')
    def accepted(self):
        self.init(); o=self.submit(2);self.transition(o['id'],'accepted',1,self.branch);return o['id']
    def cancel(self,o):return self.tx.compensate(self.u,self.b,o,{'expected_revision':2,'reason':'Customer requested cancellation'})
    def test_cancel_stock(self):
        o=self.accepted();self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.i)['on_hand'],3);self.assertEqual(self.cancel(o)['state'],'cancelled');self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.i)['on_hand'],5);self.fail(409,self.cancel,o)
    def test_cancel_race(self):
        o=self.accepted()
        def attempt(_):
            try:self.cancel(o);return 200
            except Fault as e:return e.status
        with ThreadPoolExecutor(2) as p:self.assertEqual(sorted(p.map(attempt,[1,2])),[200,409])
        self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.i)['on_hand'],5)
    def test_payment_blocks_cancellation(self):
        o=self.accepted();Finance(self.cfg).merchant(self.u,self.b,o,{'action':'offline_receipt','amount_minor':1000,'currency':'KWD','request_key':secrets.token_hex(32)});self.fail(409,self.cancel,o);self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.i)['on_hand'],3)
    def test_recount_blocks_cancellation(self):
        o=self.accepted();v=self.inv.read(self.u,self.b,self.branch,self.i);self.inv.reconcile(self.u,self.b,self.branch,self.i,{'expected_revision':v['revision'],'on_hand':3,'reason':'Physical recount'});self.fail(409,self.cancel,o)
    def test_reconcile_no_money(self):
        o=self.accepted();f=Finance(self.cfg);f.merchant(self.u,self.b,o,{'action':'offline_receipt','amount_minor':1000,'currency':'KWD','request_key':secrets.token_hex(32)});d={'currency':'KWD','external_received_minor':1000,'external_refunded_minor':0};v=self.tx.reconcile(self.u,self.b,o,d);self.assertTrue(v['matches_declarations']);self.assertFalse(v['provider_verified']);self.assertEqual(self.tx.reconcile(self.u,self.b,o,{**d,'external_received_minor':900})['receipt_difference_minor'],-100)
        other=self.ident.register('other@test.example','password-12345','other')['id'];b=self.ident.create_business(other,'Other')['id'];self.fail(404,self.tx.reconcile,other,b,o,d)

class ConversionTests(unittest.TestCase):
    setUp=rb.RequestTests.setUp; replace=rb.RequestTests.replace; publish=rb.RequestTests.publish; enable=rb.RequestTests.enable; p=rb.RequestTests.p;submit=rb.RequestTests.submit; action=rb.RequestTests.action; fail=rb.RequestTests.fail; stock=rb.RequestTests.stock;quote=rb.RequestTests.quote;offer=rb.RequestTests.offer
    def init(self):
        self.tx=Transactions(self.cfg); self.enable('product');Orders(self.cfg).settings(self.u,self.b,self.k,{'enabled':True});self.item=self.stock();r=self.submit();return self.action(r,'confirm',ttl_seconds=600)
    def consent(self,r):
        v=self.tx.authorize(r['id'],self.secret);t=v['estimate']['totals'][0];return self.tx.authorize(r['id'],self.secret,{'expected_revision':r['revision'],'amount_minor':t['amount_minor'],'currency':t['currency']})
    def test_conversion(self):
        r=self.init();d={'expected_revision':r['revision']};self.fail(409,self.tx.convert,self.u,self.b,r['id'],d);self.assertEqual(self.consent(r)['status'],'authorized');o=self.tx.convert(self.u,self.b,r['id'],d);self.assertEqual(o['state'],'accepted');self.assertEqual(self.tx.convert(self.u,self.b,r['id'],d)['id'],o['id']);self.assertEqual(self.tx.authorize(r['id'],self.secret)['order_id'],o['id']);self.assertEqual(Orders(self.cfg).guest(o['id'],self.secret)['state'],'accepted');self.assertEqual(self.s.guest(r['id'],self.secret)['hold']['state'],'consumed');self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.item)['on_hand'],2);self.tx.compensate(self.u,self.b,o['id'],{'expected_revision':2,'reason':'Cancellation'});self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.item)['on_hand'],4)
    def test_stale_or_expired_conversion(self):
        r=self.init();self.fail(409,self.tx.authorize,r['id'],self.secret,{'expected_revision':2,'amount_minor':1,'currency':'KWD'});self.consent(r)
        with patch('tcdc.transactions.now',return_value=r['hold']['expires_at']):self.fail(409,self.tx.convert,self.u,self.b,r['id'],{'expected_revision':2})
        self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.item)['on_hand'],4)
    def test_conversion_concurrency(self):
        r=self.init();self.consent(r)
        def run(_):return self.tx.convert(self.u,self.b,r['id'],{'expected_revision':2})['id']
        with ThreadPoolExecutor(2) as p:ids=list(p.map(run,[1,2]))
        self.assertEqual(ids[0],ids[1]);self.assertEqual(self.inv.read(self.u,self.b,self.branch,self.item)['on_hand'],2)
    def test_counteroffer(self):
        self.tx=Transactions(self.cfg);r=self.quote();r=self.offer(r);d={'expected_revision':2,'amount_minor':100000,'currency':'KWD','terms':'Collect tomorrow'};self.fail(404,self.tx.counter,r['id'],secrets.token_hex(32),d);v=self.tx.counter(r['id'],self.secret,d);self.assertEqual(v['state'],'submitted');self.assertIsNone(v['offer']);self.fail(409,self.s.guest,r['id'],self.secret,{'action':'accept','expected_revision':3});v=self.offer(r,3,amount_minor=100000);v=self.s.guest(r['id'],self.secret,{'action':'accept','expected_revision':4});self.assertEqual(v['state'],'accepted');self.assertEqual(v['history'][2]['details']['counteroffer']['amount_minor'],100000)
