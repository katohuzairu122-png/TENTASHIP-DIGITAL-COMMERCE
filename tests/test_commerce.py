import unittest,tempfile,io,json
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products
from tcdc.qr import QR
from tcdc.storefront import Storefront

class CommerceTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.cfg=Config('test',Path(tmp.name)); migrate(self.cfg.database)
        i=Identity(self.cfg.database); self.u=i.register('owner@example.test','password-12345','local')['id']; self.b=i.create_business(self.u,'Shop')['id']; self.cat=Catalogue(self.cfg.database); self.k=self.cat.create(self.u,self.b,{'name':'Shop'})['id']; self.e=self.cat.entry(self.u,self.b,self.k,{'name':'Shirt','kind':'product'})['id']; self.other=self.cat.entry(self.u,self.b,self.k,{'name':'Bag','kind':'product'})['id']; self.detail={'description':'Cotton','attributes':{'Material':'Cotton'},'price':{'currency':'KWD','amount_minor':15000,'discount_minor':14000,'bulk':[{'min_quantity':5,'unit_amount_minor':12000}]},'variants':[{'sku':'blue','options':{'Colour':'Blue'}},{'sku':'red','options':{'Colour':'Red'},'amount_minor':16000}]}; self.replace(self.e,self.detail); self.replace(self.other,{'price':{'currency':'USD','amount_minor':2500}}); self.publish(); self.url='/api/v1/public/commerce/store/'+self.k+'/quote'
    def replace(self,e,detail): return Products(self.cfg.database).replace(self.u,self.b,self.k,e,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision'],'details':detail})
    def publish(self): return self.cat.publish(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision']})
    def request(self,path,method='GET',data=None):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO=path,REQUEST_METHOD=method)
        if data is not None:
            raw=json.dumps(data).encode(); e.update(CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json'); e['wsgi.input']=io.BytesIO(raw)
        out=[]; raw=b''.join(create_app(self.cfg)(e,lambda s,h:out.extend([s,dict(h)]))); return int(out[0].split()[0]),out[1],raw.decode()
    def line(self,entry=None,sku='blue',n=1): return {'entry_id':entry or self.e,'variant_sku':sku,'quantity':n}
    def calc(self,lines=None,version=1,url=None):
        code,h,raw=self.request(url or self.url,'POST',{'version':version,'lines':lines if lines is not None else [self.line()]}); return code,json.loads(raw)
    def test_guest_page(self):
        code,h,raw=self.request('/commerce/store/'+self.k); self.assertEqual(code,200); self.assertIn('Shirt',raw); self.assertIn('Cotton',raw); self.assertIn('id="search"',raw); self.assertIn('id="comparison"',raw); self.assertIn('id="basket"',raw); self.assertIn('No account, order, payment or reservation is created',raw); self.assertIn('/commerce/store/'+self.k,self.request('/store/'+self.k)[2]); self.assertIn('javascript',self.request('/assets/commerce.js')[1]['Content-Type'])
    def test_discount_and_bulk(self):
        for n,unit in [(1,14000),(5,12000),(100,12000)]:
            code,v=self.calc([self.line(n=n)]); self.assertEqual(code,200); self.assertEqual(v['lines'][0]['unit_amount_minor'],unit); self.assertEqual(v['totals'][0]['amount_minor'],unit*n); self.assertFalse(v['order_created']); self.assertFalse(v['stock_reserved'])
    def test_variant_override(self): self.assertEqual(self.calc([self.line(sku='red',n=5)])[1]['lines'][0]['subtotal_minor'],80000)
    def test_currency_separation(self):
        code,v=self.calc([self.line(),self.line(self.other,None,2)]); self.assertEqual(code,200); self.assertEqual({x['currency']:x['amount_minor'] for x in v['totals']},{'KWD':14000,'USD':5000})
    def test_invalid_variant(self):
        for sku in (None,'bogus',1,[]): self.assertEqual(self.calc([self.line(sku=sku)])[0],400)
        self.assertEqual(self.calc([self.line(self.other,'blue')])[0],400)
    def test_bad_quantities_and_tampered_prices(self):
        for n in (0,101,True,1.5,'3'): self.assertEqual(self.calc([self.line(n=n)])[0],400)
        self.assertEqual(self.calc([{**self.line(),'unit_amount_minor':1}])[0],400)
    def test_limits_and_duplicates(self):
        self.assertEqual(self.calc([])[0],400); self.assertEqual(self.calc([self.line()]*51)[0],400); self.assertEqual(self.calc([self.line(),self.line()])[0],400)
    def test_draft_isolation_and_stale(self):
        self.replace(self.e,{**self.detail,'price':{'currency':'KWD','amount_minor':19000}}); self.assertEqual(self.calc()[1]['lines'][0]['unit_amount_minor'],14000); self.publish(); self.assertEqual(self.calc()[0],409); self.assertEqual(self.calc(version=2)[1]['lines'][0]['unit_amount_minor'],19000)
    def test_withdraw(self):
        self.cat.withdraw(self.u,self.b,self.k); self.assertEqual(self.calc()[0],404); self.assertEqual(self.request('/commerce/store/'+self.k)[0],404)
    def test_qr_scope_and_disable(self):
        svc=QR(self.cfg.database); q=svc.create(self.u,self.b,{'catalogue_id':self.k,'kind':'product','target_id':self.e,'label':'Shirt'})['id']; p='/commerce/q/'+q; url='/api/v1/public/commerce/q/'+q+'/quote'; raw=self.request(p)[2]; self.assertIn('Shirt',raw); self.assertNotIn('Bag',raw); self.assertEqual(self.calc(url=url)[0],200); self.assertEqual(self.calc([self.line(self.other,None)],url=url)[0],404); self.assertEqual(svc.private(self.u,self.b,q,True)['total'],0); svc.change(self.u,self.b,q,{'status':'disabled','expected_revision':1}); self.assertEqual(self.calc(url=url)[0],404)
    def test_foreign_catalogue_entry(self):
        k=self.cat.create(self.u,self.b,{'name':'Separate'})['id']; e=self.cat.entry(self.u,self.b,k,{'name':'Outside','kind':'product'})['id']; self.assertEqual(self.calc([self.line(e,None)])[0],404)
    def test_hidden_prices(self):
        Storefront(self.cfg.database).replace(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision'],'design':{'show_prices':False}}); self.publish(); self.assertNotIn('Add to basket',self.request('/commerce/store/'+self.k)[2]); self.assertEqual(self.calc(version=2)[0],409)
    def test_markup_escaped(self):
        self.cat.change_item(self.u,self.b,self.k,'entries',self.e,{'name':'<img src=x onerror=alert(1)>'}); self.publish(); raw=self.request('/commerce/store/'+self.k)[2]; self.assertNotIn('<img src=x',raw); self.assertIn('&lt;img',raw)
    def test_methods(self):
        self.assertEqual(self.request(self.url)[0],405); self.assertEqual(self.request('/commerce/store/'+self.k,'POST',{})[0],405)
