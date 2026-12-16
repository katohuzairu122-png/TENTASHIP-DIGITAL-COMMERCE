import io,json,tempfile,unittest,shutil
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.app import create_app
from tcdc.identity import Identity
from tcdc.catalogue import Catalogue
from tcdc.products import Products

class StorefrontTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.config=Config('test',Path(tmp.name)); migrate(self.config.database)
        self.i=Identity(self.config.database); self.u=self.i.register('owner@example.test','password-12345','local')['id']; self.token=self.i.login('owner@example.test','password-12345','local')['access_token']; self.b=self.i.create_business(self.u,'Merchant')['id']; self.cat=Catalogue(self.config.database); self.k=self.cat.create(self.u,self.b,{'name':'Summer <Sale>','industry':'fashion'})['id']; self.e=self.cat.entry(self.u,self.b,self.k,{'name':'Shirt','kind':'product'})['id']; self.path=f'/api/v1/businesses/{self.b}/catalogues/{self.k}/storefront'; self.public='/store/'+self.k
    def request(self,path,method='GET',data=None,token=None):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO=path,REQUEST_METHOD=method)
        if data is not None:
            raw=json.dumps(data).encode(); e.update(CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json'); e['wsgi.input']=io.BytesIO(raw)
        if token: e['HTTP_AUTHORIZATION']='Bearer '+token
        out=[]; raw=b''.join(create_app(self.config)(e,lambda s,h:out.extend([s,dict(h)]))); return int(out[0].split()[0]),out[1],raw.decode()
    def get(self,token=True): return self.request(self.path,token=self.token if token else None)
    def put(self,design,rev=None,token=None):
        return self.request(self.path,'PUT',{'expected_revision':json.loads(self.get()[2])['revision'] if rev is None else rev,'design':design},token or self.token)
    def publish(self): return self.cat.publish(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision']})
    def test_default_and_legacy(self):
        self.assertEqual(json.loads(self.get()[2])['design']['template'],'grid'); self.publish(); self.assertNotIn('storefront',self.cat.public(self.k)); self.assertIn('class="grid teal"',self.request(self.public)[2])
    def test_draft_private(self): self.assertEqual(self.request(self.public)[0],404); self.assertEqual(self.get(False)[0],401)
    def test_revision_and_publish(self):
        self.publish(); old=self.request(self.public)[2]; self.assertEqual(self.put({'brand_name':'New brand','template':'menu','palette':'plum'})[0],200); self.assertEqual(self.request(self.public)[2],old); self.publish(); self.assertIn('New brand',self.request(self.public)[2]); self.assertIn('class="menu plum"',self.request(self.public)[2]); self.assertEqual(self.put({},1)[0],409)
    def test_invalid_designs(self):
        for value in [{'palette':'url(x)'},{'template':[]},{'show_prices':1},{'tagline':'x'*181},{'css':'x'},None]: self.assertEqual(self.put(value)[0],400)
    def test_escape(self):
        self.put({'brand_name':'<script>alert(1)</script>','tagline':'<img src=x onerror=alert(1)>'}); self.publish(); body=self.request(self.public)[2]; self.assertNotIn('<script>',body); self.assertNotIn('<img ',body); self.assertIn('&lt;script&gt;',body); self.assertIn('Summer &lt;Sale&gt;',body)
    def test_other_tenant_and_staff(self):
        u=self.i.register('other@example.test','password-12345','local')['id']; t=self.i.login('other@example.test','password-12345','local')['access_token']; self.assertEqual(self.request(self.path,token=t)[0],404); branch=self.i.create_branch(self.u,self.b,'Main','UTC')['id']; self.i.grant(self.u,self.b,u,'staff',branch); self.assertEqual(self.request(self.path,token=t)[0],403); self.assertEqual(self.put({},token=t)[0],403)
    def test_manager_can_edit(self):
        u=self.i.register('manager@example.test','password-12345','local')['id']; t=self.i.login('manager@example.test','password-12345','local')['access_token']; self.i.grant(self.u,self.b,u,'manager',None); self.assertEqual(self.put({'template':'editorial'},token=t)[0],200)
    def test_display_preferences(self):
        rev=self.cat.detail(self.u,self.b,self.k)['revision']; Products(self.config.database).replace(self.u,self.b,self.k,self.e,{'expected_revision':rev,'details':{'description':'Test fabric','price':{'currency':'KWD','amount_minor':12345,'discount_minor':10000}}}); self.publish(); body=self.request(self.public)[2]; self.assertIn('KWD 10.000',body); self.assertIn('Test fabric',body); self.put({'show_prices':False,'show_descriptions':False}); self.publish(); body=self.request(self.public)[2]; self.assertNotIn('KWD 10.000',body); self.assertNotIn('Test fabric',body)
    def test_withdraw_and_archive(self):
        self.publish(); self.cat.withdraw(self.u,self.b,self.k); self.assertEqual(self.request(self.public)[0],404); self.cat.withdraw(self.u,self.b,self.k,True); self.assertEqual(self.put({})[0],409)
    def test_assets_and_headers(self):
        for path,mime in [('/merchant/design','text/html'),('/assets/storefront.css','text/css'),('/assets/editor.js','text/javascript')]:
            s,h,b=self.request(path); self.assertEqual(s,200); self.assertTrue(h['Content-Type'].startswith(mime)); self.assertIn("script-src 'self'",h['Content-Security-Policy']); self.assertEqual(h['Cache-Control'],'no-store'); self.assertEqual(self.request(path,'HEAD')[2],'')
        self.assertEqual(self.request('/assets/../db.py')[0],404)
    def test_upgrade(self):
        p=self.config.root/'prev'; p.mkdir(); [shutil.copy(f,p) for f in MIGRATIONS.glob('*.sql') if f.name<'0006']; db=self.config.root/'old.sqlite'; migrate(db,p); s=Identity(db); u=s.register('a@b.test','password-12345','local')['id']; b=s.create_business(u,'Existing')['id']; c=Catalogue(db)
        # Existing release needs its original snapshot implementation; seed a legacy publication directly.
        with connect(db) as conn:
            conn.execute("INSERT INTO catalogues(id,business_id,name,industry,status,public_version) VALUES (?,?,?,?,?,?)",('a'*32,b,'Old','general','published',1)); conn.execute('INSERT INTO catalogue_versions VALUES (?,?,?,?,?,?)',(b,'a'*32,1,json.dumps({'id':'a'*32,'name':'Old','industry':'general','groups':[],'entries':[],'collection_entries':[],'enabled_modes':['display']}),1,u))
        migrate(db); self.assertEqual(c.public('a'*32)['name'],'Old'); self.assertEqual(c.detail(u,b,'a'*32)['draft']['name'],'Old')
