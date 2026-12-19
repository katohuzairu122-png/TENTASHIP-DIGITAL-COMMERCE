try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import io,json,tempfile,unittest,sqlite3,shutil
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.app import create_app
from tcdc.identity import Identity

class CatalogueTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.c=Config('test',Path(tmp.name)); migrate(self.c.database); self.app=create_app(self.c)
        service=Identity(self.c.database); self.user=service.register('owner@example.test','local-password-123','local')['id']; self.token=service.login('owner@example.test','local-password-123','local')['access_token']; self.b=service.create_business(self.user,'Shop')['id']; self.root=f'businesses/{self.b}/catalogues'
    def req(self,path,method='GET',data=None,token=True):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO='/api/v1/'+path,REQUEST_METHOD=method)
        if data is not None:
            raw=json.dumps(data).encode(); e.update(CONTENT_LENGTH=str(len(raw)),CONTENT_TYPE='application/json'); e['wsgi.input']=io.BytesIO(raw)
        if token: e['HTTP_AUTHORIZATION']='Bearer '+(self.token if token is True else token)
        r=[]; raw=b''.join(self.app(e,lambda s,h:r.append(s))); return int(r[0].split()[0]),json.loads(raw)
    def create(self,name='Menu',industry='restaurant'):
        s,d=self.req(self.root,'POST',{'name':name,'industry':industry}); self.assertEqual(s,201); return d['id']
    def path(self,k): return self.root+'/'+k
    def entry(self,k,name='Coffee',kind='product',category=None): return self.req(self.path(k)+'/entries','POST',{'kind':kind,'name':name,'category_id':category})
    def group(self,k,kind='category',name='Drinks'): return self.req(self.path(k)+'/groups','POST',{'kind':kind,'name':name})
    def publish(self,k,expected=None):
        if expected is None: expected=self.req(self.path(k))[1]['revision']
        return self.req(self.path(k)+'/publish','POST',{'expected_revision':expected})
    def public(self,k): return self.req('public/catalogues/'+k,token=False)
    def other(self,role=None):
        s=Identity(self.c.database); u=s.register('other@example.test','local-password-123','local')['id']; t=s.login('other@example.test','local-password-123','local')['access_token']; b=s.create_business(u,'Other')['id']
        if role:
            branch=s.create_branch(self.user,self.b,'Main','UTC')['id'] if role=='staff' else None; s.grant(self.user,self.b,u,role,branch)
        return t,b
    def test_create_list_and_update(self):
        k=self.create(); self.assertEqual(self.req(self.root)[1]['items'][0]['id'],k); self.assertEqual(self.req(self.path(k),'PATCH',{'name':'New','industry':'fashion'})[1]['revision'],2)
    def test_unknown_profile(self): self.assertEqual(self.req(self.root,'POST',{'name':'X','industry':[]})[0],400)
    def test_profiles_display_only(self):
        d=self.req('catalogue-profiles',token=False)[1]['items']; self.assertEqual(len(d),8); self.assertTrue(all(p['enabled_modes']==['display'] for p in d))
    def test_no_auth(self): self.assertEqual(self.req(self.root,token=False)[0],401)
    def test_cross_tenant(self):
        k=self.create(); t,b=self.other(); self.assertEqual(self.req(self.path(k),token=t)[0],404); self.assertEqual(self.req(f'businesses/{b}/catalogues/{k}',token=t)[0],404); self.assertEqual(self.req(self.path(k)+'/archive','POST',{},t)[0],404)
    def test_staff_denied(self):
        k=self.create(); t,_=self.other('staff'); self.assertEqual(self.req(self.path(k),token=t)[0],403)
    def test_manager_allowed_and_revoked(self):
        k=self.create(); t,_=self.other('manager'); self.assertEqual(self.req(self.path(k),'PATCH',{'name':'New'},t)[0],200); u=Identity(self.c.database).authenticate(t)['id']; Identity(self.c.database).revoke(self.user,self.b,u); self.assertEqual(self.req(self.path(k),token=t)[0],404)
    def test_draft_private(self): self.assertEqual(self.public(self.create())[0],404)
    def test_empty_rejected(self): self.assertEqual(self.publish(self.create())[0],409)
    def test_groups_and_entries(self):
        k=self.create(); g=self.group(k)[1]['id']; col=self.group(k,'collection','Special')[1]['id']; e=self.entry(k,category=g)[1]['id']; self.assertEqual(self.entry(k,'Fitting','service')[0],201); data={'collection_id':col,'entry_id':e}; self.assertEqual(self.req(self.path(k)+'/collection-entries','POST',data)[0],200); self.assertEqual(self.req(self.path(k)+'/collection-entries','POST',data)[0],200); self.publish(k); d=self.public(k)[1]; self.assertEqual(len(d['entries']),2); self.assertEqual(len(d['collection_entries']),1)
    def test_group_duplicate(self):
        k=self.create(); self.group(k); self.assertEqual(self.group(k,name='drinks')[0],409)
    def test_wrong_group_type(self):
        k=self.create(); col=self.group(k,'collection')[1]['id']; self.assertEqual(self.entry(k,category=col)[0],400)
    def test_cross_catalogue_ref(self):
        a=self.create(); b=self.create('Other'); g=self.group(a)[1]['id']; self.assertEqual(self.entry(b,category=g)[0],400)
        with connect(self.c.database) as c,self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO catalogue_entries VALUES (?,?,?,?,?,?)',('x',self.b,b,'product','X',g))
    def test_bad_classification(self): self.assertEqual(self.entry(self.create(),kind='unknown')[0],400)
    def test_stale_publish(self):
        k=self.create(); self.entry(k); self.assertEqual(self.publish(k,1)[0],409); self.assertEqual(self.public(k)[0],404)
    def test_snapshot_and_republish(self):
        k=self.create(); self.entry(k); self.assertEqual(self.publish(k)[1]['public_version'],1); self.entry(k,'Tea'); self.assertEqual(len(self.public(k)[1]['entries']),1); self.assertEqual(self.publish(k)[1]['public_version'],2); self.assertEqual(len(self.public(k)[1]['entries']),2); self.assertEqual(len(self.req(self.path(k)+'/versions')[1]['items']),2)
        with connect(self.c.database) as c: self.assertEqual(len(json.loads(c.execute('SELECT snapshot FROM catalogue_versions WHERE catalogue_id=? AND version=1',(k,)).fetchone()[0])['entries']),1)
    def test_noop_publish(self):
        k=self.create(); self.entry(k); self.publish(k); self.assertEqual(self.publish(k)[1]['public_version'],1)
    def test_withdraw_and_archive(self):
        k=self.create(); self.entry(k); self.publish(k); self.assertEqual(self.req(self.path(k)+'/unpublish','POST',{})[0],200); self.assertEqual(self.public(k)[0],404); self.publish(k); self.req(self.path(k)+'/archive','POST',{}); self.assertEqual(self.public(k)[0],404); self.assertEqual(self.entry(k)[0],409); self.assertEqual(self.publish(k)[0],409)
    def test_public_projection_allowlist(self):
        k=self.create(); self.entry(k); self.publish(k); d=self.public(k)[1]; self.assertEqual(set(d),{'id','name','industry','groups','entries','collection_entries','enabled_modes','version'}); self.assertNotIn(self.user,json.dumps(d)); self.assertNotIn(self.b,json.dumps(d))
    def test_upgrade_from_batch03(self):
        p=self.c.root/'prev'; p.mkdir(); [shutil.copy(MIGRATIONS/n,p) for n in ['0001_foundation.sql','0002_identity.sql']]; db=self.c.root/'old.sqlite'; migrate(db,p); s=Identity(db); u=s.register('a@b.test','password-12345','local')['id']; b=s.create_business(u,'Existing')['id']; migrate(db)
        with connect(db) as c: self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Existing'); self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
    def test_edit_remove_draft(self):
        k=self.create(); g=self.group(k)[1]['id']; e=self.entry(k,category=g)[1]['id']; col=self.group(k,'collection','Featured')[1]['id']; self.req(self.path(k)+'/collection-entries','POST',{'collection_id':col,'entry_id':e}); self.publish(k)
        self.assertEqual(self.req(self.path(k)+'/groups/'+g,'DELETE')[0],409)
        self.assertEqual(self.req(self.path(k)+'/groups/'+g,'PATCH',{'name':'Beverages'})[0],200)
        self.assertEqual(self.req(self.path(k)+'/entries/'+e,'PATCH',{'name':'Tea','category_id':None})[0],200)
        self.assertEqual(self.req(self.path(k)+'/unlink','POST',{'collection_id':col,'entry_id':e})[0],200)
        self.assertEqual(self.req(self.path(k)+'/groups/'+g,'DELETE')[0],200)
        self.assertEqual(self.public(k)[1]['entries'][0]['name'],'Coffee'); self.publish(k); self.assertEqual(self.public(k)[1]['entries'][0]['name'],'Tea')
        self.assertEqual(self.req(self.path(k)+'/entries/'+e,'DELETE')[0],200); self.assertEqual(self.publish(k)[0],409); self.assertEqual(self.public(k)[1]['entries'][0]['name'],'Tea')
    def test_immutable_version_db(self):
        k=self.create(); self.entry(k); self.publish(k)
        with connect(self.c.database) as c:
            for sql in ['UPDATE catalogue_versions SET snapshot=\'{}\'','DELETE FROM catalogue_versions']:
                with self.assertRaises(sqlite3.IntegrityError): c.execute(sql)
