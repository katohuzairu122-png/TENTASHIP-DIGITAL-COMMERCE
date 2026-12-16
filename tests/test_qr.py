import io,json,tempfile,unittest,shutil
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.app import create_app
from tcdc.identity import Identity,Fault
from tcdc.catalogue import Catalogue
from tcdc.qr import QR

class QRTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.config=Config('test',Path(tmp.name)); migrate(self.config.database)
        self.i=Identity(self.config.database); self.u=self.i.register('owner@example.test','password-12345','local')['id']; self.token=self.i.login('owner@example.test','password-12345','local')['access_token']; self.b=self.i.create_business(self.u,'Merchant')['id']; self.branch=self.i.create_branch(self.u,self.b,'Main','UTC')['id']; self.cat=Catalogue(self.config.database); self.k=self.cat.create(self.u,self.b,{'name':'Shop'})['id']; self.e=self.cat.entry(self.u,self.b,self.k,{'name':'Shirt','kind':'product'})['id']; self.other=self.cat.entry(self.u,self.b,self.k,{'name':'Jacket','kind':'product'})['id']; self.g=self.cat.group(self.u,self.b,self.k,{'name':'Summer','kind':'collection'})['id']; self.cat.link(self.u,self.b,self.k,{'collection_id':self.g,'entry_id':self.e}); self.q=QR(self.config.database); self.path=f'/api/v1/businesses/{self.b}/qr'
    def request(self,path,method='GET',data=None,token=None,host='evil.example'):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO=path,REQUEST_METHOD=method,HTTP_HOST=host)
        if data is not None:
            raw=json.dumps(data).encode(); e.update(CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json'); e['wsgi.input']=io.BytesIO(raw)
        if token: e['HTTP_AUTHORIZATION']='Bearer '+token
        out=[]; raw=b''.join(create_app(self.config)(e,lambda s,h:out.extend([s,dict(h)]))); return int(out[0].split()[0]),out[1],raw.decode()
    def make(self,kind='business',**kwargs): return self.q.create(self.u,self.b,{'catalogue_id':self.k,'kind':kind,'label':'Entrance',**kwargs})
    def publish(self): return self.cat.publish(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision']})
    def test_stable_and_draft(self):
        q=self.make()['id']; self.assertEqual(self.request('/q/'+q)[0],404); self.publish(); self.assertIn('Shirt',self.request('/q/'+q)[2]); self.cat.update(self.u,self.b,self.k,{'name':'New shop'}); self.assertNotIn('New shop',self.request('/q/'+q)[2]); self.publish(); self.assertIn('New shop',self.request('/q/'+q)[2])
    def test_contexts(self):
        self.publish()
        for kind in ('branch','table','room','location'):
            q=self.make(kind,branch_id=self.branch,label='Desk <1>')['id']; raw=self.request('/q/'+q)[2]; self.assertIn('Main / Desk &lt;1&gt;',raw); self.assertNotIn('Desk <1>',raw)
    def test_product(self):
        self.publish(); q=self.make('product',target_id=self.e)['id']; raw=self.request('/q/'+q)[2]; self.assertIn('Shirt',raw); self.assertNotIn('Jacket',raw)
    def test_collection(self):
        self.publish(); q=self.make('collection',target_id=self.g)['id']; raw=self.request('/q/'+q)[2]; self.assertIn('Shirt',raw); self.assertNotIn('Jacket',raw)
    def test_missing_target_after_republish(self):
        self.publish(); q=self.make('product',target_id=self.other)['id']; self.cat.change_item(self.u,self.b,self.k,'entries',self.other,{},True); self.assertEqual(self.request('/q/'+q)[0],200); self.publish(); self.assertEqual(self.request('/q/'+q)[0],404)
    def test_withdraw(self):
        q=self.make()['id']; self.publish(); self.cat.withdraw(self.u,self.b,self.k); self.assertEqual(self.request('/q/'+q)[0],404); self.publish(); self.assertEqual(self.request('/q/'+q)[0],200)
    def test_status_and_revision(self):
        q=self.make()['id']; self.publish(); self.q.change(self.u,self.b,q,{'status':'disabled','expected_revision':1}); self.assertEqual(self.request('/q/'+q)[0],404); self.assertEqual(self.request(self.path+'/'+q,'PATCH',{'status':'active','expected_revision':1},self.token)[0],409); self.q.change(self.u,self.b,q,{'status':'active','expected_revision':2}); self.assertEqual(self.request('/q/'+q)[0],200); self.q.change(self.u,self.b,q,{'status':'retired','expected_revision':3}); self.assertEqual(self.request('/q/'+q)[0],404); self.assertEqual(self.request(self.path+'/'+q,'PATCH',{'status':'active','expected_revision':4},self.token)[0],409)
    def test_analytics_only_successful_get(self):
        q=self.make()['id']; self.request('/q/'+q); self.publish(); self.request('/q/'+q,'HEAD'); self.request('/q/'+q); self.request('/q/'+q); self.request('/q/'+q,'POST'); self.assertEqual(self.q.private(self.u,self.b,q,True)['total'],2)
    def test_permissions(self):
        q=self.make()['id']; u=self.i.register('other@example.test','password-12345','local')['id']; token=self.i.login('other@example.test','password-12345','local')['access_token']; self.assertEqual(self.request(self.path,token=token)[0],404); self.assertEqual(self.request(self.path+'/'+q+'/analytics',token=token)[0],404); self.i.grant(self.u,self.b,u,'staff',self.branch); self.assertEqual(self.request(self.path,token=token)[0],403); self.assertEqual(self.request(self.path+'/'+q+'/svg',token=token)[0],403)
    def test_cross_tenant_references(self):
        b=self.i.create_business(self.u,'Other')['id']; branch=self.i.create_branch(self.u,b,'Other','UTC')['id']; k=self.cat.create(self.u,b,{'name':'Other'})['id']; e=self.cat.entry(self.u,b,k,{'name':'Other','kind':'product'})['id'];
        for d in [{'kind':'branch','branch_id':branch},{'kind':'product','target_id':e},{'kind':'collection','target_id':self.e}]:
            with self.assertRaises(Fault): self.q.create(self.u,self.b,{'catalogue_id':self.k,'label':'x',**d})
        with self.assertRaises(Fault): self.q.create(self.u,self.b,{'catalogue_id':k,'kind':'business','label':'x'})
    def test_invalid_contexts(self):
        for d in [{'kind':'branch'},{'kind':'business','target_id':self.e},{'kind':'product','target_id':self.e,'branch_id':self.branch},{'kind':'redirect'},{'kind':'business','url':'https://example.com'}]:
            self.assertEqual(self.request(self.path,'POST',{'catalogue_id':self.k,'label':'x',**d},self.token)[0],400)
    def test_svg(self):
        from unittest.mock import patch
        q=self.make()['id'];
        with patch('tcdc.qr.svg',return_value='<svg/>') as gen:
            code,h,raw=self.request(self.path+'/'+q+'/svg',token=self.token); self.assertEqual(code,200); gen.assert_called_once_with('http://127.0.0.1:8080/q/'+q)
        code,h,raw=self.request(self.path+'/'+q+'/svg',token=self.token); self.assertEqual(code,200); self.assertTrue(h['Content-Type'].startswith('image/svg+xml')); self.assertIn('<svg',raw); self.assertIn('attachment',h['Content-Disposition']); self.assertEqual(self.request(self.path+'/'+q+'/svg')[0],401)
    def test_upgrade(self):
        p=self.config.root/'prev'; p.mkdir(); [shutil.copy(f,p) for f in MIGRATIONS.glob('*.sql') if f.name<'0007']; db=self.config.root/'old.sqlite'; migrate(db,p); i=Identity(db); u=i.register('a@b.test','password-12345','local')['id']; b=i.create_business(u,'Existing')['id']; cat=Catalogue(db)
        # Historical fixture only: the pre-QR schema had neither licensing nor PCOM.
        from unittest.mock import patch
        with patch('tcdc.licensing.gate'), patch('tcdc.pcom.require_capability'):
            k=cat.create(u,b,{'name':'Existing'})['id']; cat.entry(u,b,k,{'name':'Existing item','kind':'product'}); cat.publish(u,b,k,{'expected_revision':cat.detail(u,b,k)['revision']})
        migrate(db); q=QR(db).create(u,b,{'catalogue_id':k,'kind':'business','label':'Entrance'})['id']; self.assertEqual(QR(db).resolve(q)['name'],'Existing')
