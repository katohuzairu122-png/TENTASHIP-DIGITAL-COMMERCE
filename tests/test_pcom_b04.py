try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import io,json,tempfile,unittest,shutil
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.identity import Identity,Fault
from tcdc.catalogue import Catalogue
from tcdc.pcom import PCOM,REVIEWS,CAPABILITIES
from tcdc.pcom_storefront import PersonalStorefront
from tcdc.platform import Platform
from tcdc.products import Products

class StorefrontTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.cfg=Config('test',Path(tmp.name));migrate(self.cfg.database)
        self.i=Identity(self.cfg.database);self.cat=Catalogue(self.cfg.database);self.p=PCOM(self.cfg);self.s=PersonalStorefront(self.cfg);self.app=create_app(self.cfg)
        self.u,self.t,self.b,self.k,self.e=self.seed('one');self.v,self.vt,self.other,self.ok,self.oe=self.seed('two');self.op=Platform(self.cfg).provision('Synthetic','operator',30)['access_token']
    def seed(self,n):
        email=n+'@example.test';u=self.i.register(email,'password-12345',n)['id'];t=self.i.login(email,'password-12345',n)['access_token'];b=self.i.create_business(u,n)['id'];self.p.merchant(t,b,dict(legal_identity='individual',workspace='personal',operating_model='home',activity='mixed',country='UG',expected_revision=0));k=self.cat.create(u,b,{'name':n+' catalogue'})['id'];e=self.cat.entry(u,b,k,{'name':n+' public item','kind':'product'})['id'];Products(self.cfg.database).replace(u,b,k,e,{'expected_revision':self.cat.detail(u,b,k)['revision'],'details':{'price':{'currency':'UGX','amount_minor':45000}}});return u,t,b,k,e
    def configure(self,a='first-shop',r=0,t=None,b=None,k=None):return self.s.merchant(t or self.t,b or self.b,{'catalogue_id':k or self.k,'alias':a,'expected_revision':r})
    def review(self,rev=1,**kw):
        from tests.approvals import approve;approve(self.cfg.database,self.b)
        return self.p.institutional(self.op,self.b,{k:True for k in (*REVIEWS,*CAPABILITIES)}|{'expected_revision':rev,'reason':'synthetic'}|kw)
    def publish(self):return self.cat.publish(self.u,self.b,self.k,{'expected_revision':self.cat.detail(self.u,self.b,self.k)['revision']})
    def fail(self,code,fn,*args,**kwargs):
        with self.assertRaises(Fault) as ex:fn(*args,**kwargs)
        self.assertEqual(ex.exception.code,code)
    def http(self,path,method='GET',data=None,token=None):
        env={};setup_testing_defaults(env);raw=json.dumps(data).encode() if data is not None else b'';env.update(PATH_INFO=path,REQUEST_METHOD=method,CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json',HTTP_HOST='evil.example',**{'wsgi.input':io.BytesIO(raw)})
        if token:env['HTTP_AUTHORIZATION']='Bearer '+token
        meta=[];out=b''.join(self.app(env,lambda s,h:meta.extend([int(s.split()[0]),dict(h)])));return meta[0],meta[1],out.decode()
    def test_private_default_and_public_activation(self):
        self.assertFalse(self.s.merchant(self.t,self.b)['configured']);d=self.configure();self.assertFalse(d['public']);self.assertEqual(d['items'],[])
        for path in (d['path'],d['alias_path'],d['path']+'/item/'+self.e):self.assertEqual(self.http(path)[0],404)
        self.fail('pcom_publication_disabled',self.publish);self.review();self.publish();self.assertTrue(self.s.merchant(self.t,self.b)['public']);self.assertEqual(self.http(d['path'])[0],200)
    def test_mvp_discovery(self):
        d=self.configure();endpoint='/api/v1/businesses/'+self.b+'/pcom/discovery'
        public='/api/v1/public/discovery'
        self.assertEqual(self.http('/')[0],200)
        self.assertIn('Discover. Shop. Connect.',self.http('/')[2])
        self.assertEqual(json.loads(self.http(public)[2])['items'],[])
        self.assertEqual(self.http(endpoint,'PUT',{'enabled':True,'expected_revision':None},self.vt)[0],404)
        status,_,raw=self.http(endpoint,'PUT',{'enabled':True,'expected_revision':None},self.t)
        self.assertEqual(status,200);rev=json.loads(raw)['revision']
        self.assertEqual(json.loads(self.http(public)[2])['items'],[])
        self.review();self.publish()
        status,_,raw=self.http(public);self.assertEqual(status,200)
        items=json.loads(raw)['items'];self.assertEqual(len(items),1)
        self.assertEqual(items[0]['path'],d['path']);self.assertEqual(items[0]['operating_model'],'home')
        self.assertNotIn('one@example.test',raw);self.assertNotIn('private_label',raw)
        self.assertEqual(self.http(endpoint,'PUT',{'enabled':False,'expected_revision':None},self.t)[0],409)
        self.cat.withdraw(self.u,self.b,self.k)
        self.assertEqual(json.loads(self.http(public)[2])['items'],[])
    def test_customer_entry_routes_without_discovery_opt_in(self):
        d=self.configure();self.review();self.publish()
        self.assertEqual(json.loads(self.http('/api/v1/public/discovery')[2])['items'],[])
        status,_,body=self.http(d['path']);self.assertEqual(status,200)
        self.assertIn('/discover',body);self.assertIn('/track-order',body);self.assertIn('/track-request',body)
        self.assertEqual(self.http(d['alias_path'])[1]['Location'],d['path'])
        self.assertEqual(self.http(d['path']+'/item/'+self.e)[0],200)
        self.assertEqual(self.http('/api/v1/businesses/'+self.b+'/pcom/storefront/qr',token=self.t)[0],200)
        self.assertEqual(self.http('/api/v1/businesses/'+self.b+'/pcom/storefront/qr',token=self.vt)[0],404)
    def test_quotation_entry_link(self):
        d=self.configure();self.review();self.publish()
        from tcdc.requests import Requests
        Requests(self.cfg).settings(self.u,self.b,self.k,{'kind':'quote','enabled':True})
        status,_,body=self.http(d['path']);self.assertEqual(status,200)
        self.assertIn('Request a quotation',body)
        self.assertIn('/requests/store/'+self.k,body)
    def test_alias_stability_and_no_takeover(self):
        a=self.configure();self.review();self.publish();b=self.configure('new-shop',1);self.assertEqual(a['path'],b['path']);self.assertEqual(b['revision'],2)
        for alias in (a['alias_path'],b['alias_path']):
            status,headers,_=self.http(alias);self.assertEqual(status,302);self.assertEqual(headers['Location'],a['path']);self.assertEqual(headers['Cache-Control'],'no-store')
        self.fail('alias_unavailable',self.configure,'first-shop',0,self.vt,self.other,self.ok);self.fail('stale_revision',self.configure,'third-shop',1);self.assertEqual(self.configure('first-shop',2)['revision'],3)
    def test_item_snapshot_rename_and_remove(self):
        d=self.configure();self.review();self.publish();path=d['path']+'/item/'+self.e
        self.assertIn('one public item',self.http(path)[2]);self.cat.change_item(self.u,self.b,self.k,'entries',self.e,{'name':'changed draft'})
        self.assertNotIn('changed draft',self.http(path)[2]);self.publish();self.assertIn('changed draft',self.http(path)[2]);self.cat.entry(self.u,self.b,self.k,{'name':'another item','kind':'service'});self.cat.change_item(self.u,self.b,self.k,'entries',self.e,{},True);self.assertEqual(self.http(path)[0],200);self.publish();self.assertEqual(self.http(path)[0],404)
    def test_withdraw_and_revoke(self):
        d=self.configure();self.review();self.publish();self.cat.withdraw(self.u,self.b,self.k);self.assertEqual(self.http(d['alias_path'])[0],404);self.publish();self.review(2,publication=False,orders=False,appointments=False,requests=False);self.assertEqual(self.http(d['path'])[0],404);self.assertEqual(self.http(d['alias_path'])[0],404);self.review(3);self.assertEqual(self.http(d['path'])[0],404);self.publish();self.assertEqual(self.http(d['path'])[0],200)
    def test_tenant_binding_and_roles(self):
        self.fail('not_found',self.s.merchant,self.vt,self.b);self.fail('not_found',self.configure,'other-shop',0,self.t,self.b,self.ok);d=self.configure();self.i.grant(self.u,self.b,self.v,'manager',None);self.assertTrue(self.s.merchant(self.vt,self.b)['configured']);self.fail('forbidden',self.configure,'other-shop',1,self.vt,self.b,self.k);k=self.cat.create(self.u,self.b,{'name':'new'})['id'];self.fail('storefront_catalogue_immutable',self.configure,'new-shop',1,self.t,self.b,k);self.review();self.publish();self.assertEqual(self.http(d['path']+'/item/'+self.oe)[0],404)
    def test_concurrent_alias_claim(self):
        def claim(x):
            try:return self.configure('shared-shop',0,*x)['configured']
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:result=list(pool.map(claim,[(self.t,self.b,self.k),(self.vt,self.other,self.ok)]))
        self.assertCountEqual(result,[True,'alias_unavailable'])
        with connect(self.cfg.database) as c:self.assertEqual(c.execute('SELECT count(*) FROM pcom_storefronts').fetchone()[0],1)
    def test_alias_validation_and_qr_http(self):
        for invalid in ('Admin','admin','../bad','a','xx--yy','a'*32,'bad/name',None):self.fail('invalid_storefront_alias',self.configure,invalid)
        d=self.configure();endpoint='/api/v1/businesses/'+self.b+'/pcom/storefront';self.assertEqual(self.http(endpoint)[0],401);self.assertEqual(self.http(endpoint+'/qr',token=self.t)[0],404);self.review();self.publish();status,headers,body=self.http(endpoint+'/qr',token=self.t);self.assertEqual(status,200);self.assertIn('image/svg+xml',headers['Content-Type']);self.assertIn('<svg',body);self.assertEqual(self.http(d['path'],'POST')[0],405);self.assertEqual(self.http(d['path'],'HEAD')[2],'')
    def test_guest_html_escaping_and_link_scope(self):
        d=self.configure();self.review();self.cat.change_item(self.u,self.b,self.k,'entries',self.e,{'name':'<script>bad</script>'});self.publish();status,headers,body=self.http(d['path']);self.assertEqual(status,200);self.assertIn('&lt;script&gt;bad&lt;/script&gt;',body);self.assertNotIn('<script>bad</script>',body);self.assertIn(d['path']+'/item/'+self.e,body);self.assertNotIn(self.oe,body);self.assertNotIn('one@example.test',body);self.assertIn('/commerce/store/'+self.k,body);self.assertEqual(headers['Cache-Control'],'no-store')
    def test_upgrade_and_immutable_alias(self):
        old=self.cfg.root/'old';old.mkdir();[shutil.copy(x,old) for x in [f for f in sorted(MIGRATIONS.glob('*.sql')) if int(f.name.split('_')[0])<=23]];db=self.cfg.root/'old.sqlite';migrate(db,old);i=Identity(db);u=i.register('old@example.test','password-12345','old')['id'];b=i.create_business(u,'Existing')['id'];migrate(db);migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT);self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Existing');self.assertFalse(c.execute('PRAGMA foreign_key_check').fetchall())
        self.configure();import sqlite3
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM pcom_storefront_aliases')
