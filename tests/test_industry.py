import tempfile, unittest, json, io
from pathlib import Path
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import migrate, connect
from tcdc.identity import Identity, Fault
from tcdc.catalogue import Catalogue, PROFILES
from tcdc.storefront import Storefront, TEMPLATES
from tcdc.industry import Industry, packages
from tcdc.app import create_app

class IndustryTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.cfg=Config('test',Path(tmp.name)); migrate(self.cfg.database)
        self.i=Identity(self.cfg.database); self.u=self.i.register('owner@sample.test','password-12345','test')['id']; self.b=self.i.create_business(self.u,'Merchant')['id']; self.s=Industry(self.cfg.database); self.cat=Catalogue(self.cfg.database)
    def create(self,p='restaurant',version=1,name='New catalogue',u=None,b=None): return self.s.create(u or self.u,b or self.b,{'package_id':p,'package_version':version,'name':name})
    def fault(self,status,fn,*args,**kw):
        with self.assertRaises(Fault) as x: fn(*args,**kw)
        self.assertEqual(x.exception.status,status)
    def test_registry(self):
        ps=packages(); self.assertEqual(len(ps),13); self.assertEqual(len({p['id'] for p in ps}),13); self.assertEqual({p['block'] for p in ps},{'15A','15B','15C','15D','15E'})
        for p in ps:
            self.assertIn(p['profile'],PROFILES); self.assertIn(p['template'],TEMPLATES); self.assertEqual(p['enabled_modes'],['display']); self.assertEqual(len(set(p['categories'])),len(p['categories']))
        ps[0]['categories'].clear(); self.assertTrue(packages()[0]['categories'])
    def test_every_package_creates_private_draft(self):
        for p in packages():
            r=self.create(p['id']); d=self.cat.detail(self.u,self.b,r['id']); self.assertEqual(d['status'],'draft'); self.assertEqual(d['industry'],p['profile']); self.assertEqual(d['draft']['enabled_modes'],['display']); self.assertEqual(d['draft']['entries'],[]); self.assertEqual({g['name'] for g in d['draft']['groups']},set(p['categories'])); self.assertEqual(d['draft']['storefront']['template'],p['template']); self.fault(404,self.cat.public,r['id']); self.fault(409,self.cat.publish,self.u,self.b,r['id'],{'expected_revision':r['revision']})
        with connect(self.cfg.database) as c:
            for table in ('order_settings','request_modes','booking_resources','inventory_items','commerce_orders','catalogue_versions'):
                self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
    def test_validation(self):
        for p in ('unknown',[],{},None): self.fault(400,self.create,p)
        for v in (0,2): self.fault(409,self.create,version=v)
        for v in (True,'1',None): self.fault(400,self.create,version=v)
        self.fault(400,self.create,name=' '); self.fault(400,self.s.create,self.u,self.b,{'package_id':'restaurant','package_version':1,'name':'OK','enable_orders':True})
        self.assertEqual(self.cat.list(self.u,self.b),[])
    def test_permissions(self):
        v=self.i.register('other@sample.test','password-12345','other')['id']; self.fault(404,self.create,u=v); branch=self.i.create_branch(self.u,self.b,'Main','UTC')['id']; self.i.grant(self.u,self.b,v,'staff',branch); self.fault(403,self.create,u=v); self.i.grant(self.u,self.b,v,'manager',None); self.create(u=v); self.i.revoke(self.u,self.b,v); self.fault(404,self.create,u=v)
        self.assertEqual(len(self.cat.list(self.u,self.b)),1)
    def test_rollback(self):
        with patch('tcdc.industry.normalize',side_effect=Fault(400,'test_failure')): self.fault(400,self.create)
        self.assertEqual(self.cat.list(self.u,self.b),[])
        with connect(self.cfg.database) as c:
            for table in ('catalogue_groups','storefront_designs'): self.assertEqual(c.execute('SELECT COUNT(*) FROM '+table).fetchone()[0],0)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM identity_audit WHERE action LIKE 'catalogue.%'").fetchone()[0],0)
    def test_capacity(self):
        with patch('tcdc.industry.MAX_CATALOGUES',1): self.create(); self.fault(409,self.create)
        self.assertEqual(len(self.cat.list(self.u,self.b)),1)
    def test_existing_catalogue_untouched_and_audit(self):
        old=self.cat.create(self.u,self.b,{'name':'Existing'}); self.cat.entry(self.u,self.b,old['id'],{'kind':'product','name':'Item'}); d=self.cat.detail(self.u,self.b,old['id']); self.cat.publish(self.u,self.b,old['id'],{'expected_revision':d['revision']}); before=self.cat.public(old['id']); new=self.create('jewellery'); self.assertEqual(before,self.cat.public(old['id']))
        with connect(self.cfg.database) as c: self.assertEqual(c.execute("SELECT COUNT(*) FROM identity_audit WHERE action='industry.package.jewellery.v1' AND target_id=?",(new['id'],)).fetchone()[0],1)
    def test_normal_edit_and_publish(self):
        r=self.create('fashion'); k=r['id']; d=self.cat.detail(self.u,self.b,k); group=d['draft']['groups'][0]['id']; self.cat.entry(self.u,self.b,k,{'name':'Real shirt','kind':'product','category_id':group}); d=self.cat.detail(self.u,self.b,k); self.cat.publish(self.u,self.b,k,{'expected_revision':d['revision']}); public=self.cat.public(k); self.assertEqual(public['entries'][0]['name'],'Real shirt'); self.assertEqual(public['enabled_modes'],['display']); self.assertEqual(public['storefront']['template'],'grid')
    def test_routes(self):
        token=self.i.login('owner@sample.test','password-12345','test')['access_token']; path='/api/v1/businesses/'+self.b+'/industry-packages'
        def req(url,method='GET',auth=None,data=None):
            env={}; setup_testing_defaults(env); env.update(PATH_INFO=url,REQUEST_METHOD=method); raw=json.dumps(data).encode() if data is not None else b''
            if raw: env.update(CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json',**{'wsgi.input':io.BytesIO(raw)})
            if auth: env['HTTP_AUTHORIZATION']='Bearer '+auth
            out=[]; body=b''.join(create_app(self.cfg)(env,lambda s,h:out.extend([s,dict(h)]))); return int(out[0].split()[0]),out[1],json.loads(body)
        payload={'package_id':'cafe','package_version':1,'name':'Cafe'}
        self.assertEqual(req('/api/v1/industry-packages')[0],200); self.assertEqual(req('/api/v1/industry-packages','POST')[0],405); self.assertEqual(req(path,'POST',data=payload)[0],401); self.assertEqual(req(path,'GET',token)[0],405); self.assertEqual(req(path,'POST',token,payload)[0],201)
