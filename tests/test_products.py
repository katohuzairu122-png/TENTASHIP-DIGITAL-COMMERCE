import json, shutil, sqlite3, unittest
import test_catalogue as base
from tcdc.db import connect,migrate,MIGRATIONS
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products

class ProductTests(unittest.TestCase):
    setUp=base.CatalogueTests.setUp
    req=base.CatalogueTests.req
    create=base.CatalogueTests.create
    path=base.CatalogueTests.path
    entry=base.CatalogueTests.entry
    publish=base.CatalogueTests.publish
    public=base.CatalogueTests.public
    other=base.CatalogueTests.other
    def item(self,kind='product'):
        k=self.create(); e=self.entry(k,kind=kind)[1]['id']; return k,e
    def endpoint(self,k,e): return self.path(k)+'/entries/'+e+'/details'
    def put(self,k,e,details,token=True,rev=None):
        if rev is None: rev=self.req(self.path(k))[1]['revision']
        return self.req(self.endpoint(k,e),'PUT',{'expected_revision':rev,'details':details},token)
    def sample(self):
        return {'description':'Cotton shirt','sku':'SHIRT','specifications':{'Material':'Cotton'},'attributes':{'Fit':'Regular'},'variants':[{'sku':'SHIRT-BL-M','options':{'Colour':'Blue','Size':'M'},'amount_minor':12500}], 'price':{'currency':'KWD','amount_minor':15000,'discount_minor':14000,'bulk':[{'min_quantity':5,'unit_amount_minor':12000},{'min_quantity':10,'unit_amount_minor':10000}]},'media':[{'kind':'image','url':'https://merchant.example/shirt.jpg','alt':'Blue shirt'},{'kind':'video','url':'https://merchant.example/shirt.mp4','alt':''}]}
    def test_roundtrip_and_currency(self):
        k,e=self.item(); self.assertIsNone(self.req(self.endpoint(k,e))[1]['details']); s,d=self.put(k,e,self.sample()); self.assertEqual(s,200); self.assertEqual(d['details']['price']['minor_unit_digits'],3); self.assertEqual(self.req(self.endpoint(k,e))[1]['details'],d['details']); self.assertEqual(self.req(self.path(k))[1]['draft']['entries'][0]['details'],d['details'])
    def test_service_details(self):
        k,e=self.item('service'); self.assertEqual(self.put(k,e,{'description':'Fitting','price':{'currency':'UGX','amount_minor':10000}})[1]['details']['price']['minor_unit_digits'],0)
    def test_snapshot_isolation(self):
        k,e=self.item(); self.put(k,e,self.sample()); self.publish(k); original=self.public(k)[1]; self.put(k,e,{'description':'changed'}); self.assertEqual(self.public(k)[1],original); self.publish(k); self.assertEqual(self.public(k)[1]['entries'][0]['details']['description'],'changed'); self.assertEqual(self.public(k)[1]['version'],2)
    def test_guest_cannot_read_private(self):
        k,e=self.item(); self.put(k,e,self.sample()); self.assertEqual(self.req(self.endpoint(k,e),token=False)[0],401); self.assertEqual(self.public(k)[0],404)
    def test_cross_tenant(self):
        k,e=self.item(); t,b=self.other(); self.assertEqual(self.req(self.endpoint(k,e),token=t)[0],404); self.assertEqual(self.put(k,e,{},t)[0],404); self.assertEqual(self.req(f'businesses/{b}/catalogues/{k}/entries/{e}/details',token=t)[0],404)
    def test_staff_denied(self):
        k,e=self.item(); t,_=self.other('staff'); self.assertEqual(self.put(k,e,{},t)[0],403)
    def test_manager_allowed(self):
        k,e=self.item(); t,_=self.other('manager'); self.assertEqual(self.put(k,e,{},t)[0],200)
    def test_stale_revision(self):
        k,e=self.item(); rev=self.req(self.path(k))[1]['revision']; self.put(k,e,{},rev=rev); self.assertEqual(self.put(k,e,self.sample(),rev=rev)[0],409)
    def test_invalid_prices_atomic(self):
        k,e=self.item(); self.put(k,e,self.sample()); before=self.req(self.path(k))[1];
        for p in [{'currency':'KWD','amount_minor':1.5},{'currency':'KWD','amount_minor':True},{'currency':'USD','amount_minor':-1},{'currency':'ZZZ','amount_minor':100},{'currency':'USD','amount_minor':100,'discount_minor':101},{'currency':'USD','amount_minor':100,'bulk':[{'min_quantity':2,'unit_amount_minor':110}]},{'currency':'USD','amount_minor':100,'bulk':[{'min_quantity':5,'unit_amount_minor':90},{'min_quantity':4,'unit_amount_minor':80}]}]:
            with self.subTest(p=p): self.assertEqual(self.put(k,e,{'price':p})[0],400)
        self.assertEqual(self.req(self.path(k))[1],before)
    def test_duplicate_variants(self):
        k,e=self.item(); a={'sku':'A','options':{'Size':'M'}}; b={'sku':'B','options':{'size':'m'}}; self.assertEqual(self.put(k,e,{'variants':[a,b]})[0],400); self.assertEqual(self.put(k,e,{'variants':[a,{'sku':'a','options':{'Size':'L'}}]})[0],400)
    def test_variant_price_requires_currency(self):
        k,e=self.item(); self.assertEqual(self.put(k,e,{'variants':[{'sku':'X','options':{'Size':'S'},'amount_minor':2}]})[0],400)
    def test_bad_media(self):
        k,e=self.item()
        for url in ['http://example.com/x','javascript:alert(1)','https://user:pass@example.com/x','https://example.com/x?token=secret','https://example.com/x#fragment','https://example.com:8080/x']:
            with self.subTest(url=url): self.assertEqual(self.put(k,e,{'media':[{'kind':'image','url':url,'alt':'item'}]})[0],400)
    def test_private_fields_rejected(self):
        k,e=self.item(); self.assertEqual(self.put(k,e,{'supplier_cost':1})[0],400); self.assertEqual(self.put(k,e,{'attributes':{'A':'a','a':'b'}})[0],400)
    def test_wrong_entry_context(self):
        k,e=self.item(); other=self.create('Other'); self.assertEqual(self.put(other,e,{})[0],404)
        with connect(self.c.database) as c,self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO product_details VALUES (?,?,?,?)',(self.b,other,e,'{}'))
    def test_delete_cascades_preserves_snapshot(self):
        k,e=self.item(); self.put(k,e,self.sample()); self.publish(k); self.assertEqual(self.req(self.path(k)+'/entries/'+e,'DELETE')[0],200); self.assertEqual(self.req(self.endpoint(k,e))[0],404); self.assertEqual(self.public(k)[1]['entries'][0]['details']['sku'],'SHIRT');
        with connect(self.c.database) as c: self.assertEqual(c.execute('SELECT COUNT(*) FROM product_details').fetchone()[0],0)
    def test_archive_blocks_changes(self):
        k,e=self.item(); self.req(self.path(k)+'/archive','POST',{}); self.assertEqual(self.put(k,e,{})[0],409)
    def test_upgrade_preserves_published_data(self):
        k,e=self.item(); self.publish(k); original=self.public(k)[1]; p=self.c.root/'previous'; p.mkdir();
        for f in sorted(MIGRATIONS.glob('000[123]*')): shutil.copy(f,p)
        db=self.c.root/'previous.sqlite'; migrate(db,p); ident=Identity(db); u=ident.register('upgrade@local.test','password-12345','local')['id']; b=ident.create_business(u,'Existing')['id'];
        # Batch 04 published record, created without invoking the new snapshot logic.
        with connect(db) as c:
            c.execute('INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,?,?,?)',(k,b,'Menu','retail','published',1)); c.execute('INSERT INTO catalogue_entries VALUES (?,?,?,?,?,?)',(e,b,k,'product','Coffee',None)); snap={x:y for x,y in original.items() if x!='version'}; c.execute('INSERT INTO catalogue_versions VALUES (?,?,?,?,?,?)',(b,k,1,json.dumps(snap),1,u))
        migrate(db); self.assertEqual(Catalogue(db).public(k),original); self.assertIsNone(Products(db).get(u,b,k,e)['details']); self.assertEqual(Products(db).replace(u,b,k,e,{'expected_revision':1,'details':{'description':'new'}})['revision'],2); self.assertEqual(Catalogue(db).public(k),original)
