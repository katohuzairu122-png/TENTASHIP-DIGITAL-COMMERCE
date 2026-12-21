try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import io,json,tempfile,unittest,sqlite3
from pathlib import Path
from wsgiref.util import setup_testing_defaults
from tcdc.config import Config
from tcdc.db import migrate,connect
from tcdc.app import create_app
from tcdc.identity import digest

class IdentityTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup); self.c=Config('test',Path(tmp.name)); migrate(self.c.database); self.app=create_app(self.c)
        self.p='local-test-password-123'
    def req(self,path,method='GET',data=None,token=None,ip='127.0.0.1'):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO='/api/v1/'+path,REQUEST_METHOD=method,REMOTE_ADDR=ip)
        if data is not None:
            b=json.dumps(data).encode(); e.update(CONTENT_LENGTH=str(len(b)),CONTENT_TYPE='application/json'); e['wsgi.input']=io.BytesIO(b)
        if token: e['HTTP_AUTHORIZATION']='Bearer '+token
        r=[]; body=b''.join(self.app(e,lambda s,h:r.append(s))); return int(r[0].split()[0]),json.loads(body)
    def user(self,name):
        email=name+'@example.test'; s,u=self.req('auth/register','POST',{'email':email,'password':self.p}); self.assertEqual(s,201)
        s,t=self.req('auth/login','POST',{'email':email,'password':self.p}); self.assertEqual(s,200); return u['id'],t['access_token']
    def business(self,t,name='Shop'):
        s,b=self.req('businesses','POST',{'name':name},t); self.assertEqual(s,201); return b['id']
    def branch(self,t,b,name='Main'):
        s,r=self.req(f'businesses/{b}/branches','POST',{'name':name,'timezone':'Asia/Kuwait'},t); self.assertEqual(s,201); return r['id']
    def grant(self,t,b,u,role,branch=None): return self.req(f'businesses/{b}/members','POST',{'user_id':u,'role':role,'branch_id':branch},t)
    def test_auth_lifecycle(self):
        u,t=self.user('alice'); self.assertEqual(self.req('me',token=t)[1]['id'],u); self.assertEqual(self.req('auth/logout','POST',{},t)[0],200); self.assertEqual(self.req('me',token=t)[0],401)
    def test_hashes(self):
        u,t=self.user('alice')
        with connect(self.c.database) as c:
            self.assertNotIn(self.p,c.execute('SELECT password_hash FROM users').fetchone()[0]); self.assertEqual(c.execute('SELECT token_hash FROM sessions').fetchone()[0],digest(t))
    def test_expired_session(self):
        _,t=self.user('alice')
        with connect(self.c.database) as c: c.execute('UPDATE sessions SET expires_at=0')
        self.assertEqual(self.req('me',token=t)[0],401)
    def test_duplicate_email(self):
        self.user('alice'); self.assertEqual(self.req('auth/register','POST',{'email':'ALICE@example.test','password':self.p})[0],409)
    def test_invalid_password(self): self.assertEqual(self.req('auth/register','POST',{'email':'x@example.test','password':'short'})[0],400)
    def test_wrong_password(self):
        self.user('alice'); self.assertEqual(self.req('auth/login','POST',{'email':'alice@example.test','password':'wrong-password-123'})[0],401)
    def test_login_throttle(self):
        for _ in range(8): self.assertEqual(self.req('auth/login','POST',{'email':'unknown@example.test','password':self.p})[0],401)
        self.assertEqual(self.req('auth/login','POST',{'email':'unknown@example.test','password':self.p})[0],429)
    def test_auth_required(self): self.assertEqual(self.req('businesses')[0],401)
    def test_business_owner_atomic(self):
        u,t=self.user('owner'); b=self.business(t); self.assertEqual(self.req('businesses',token=t)[1]['items'][0]['role'],'owner')
        with connect(self.c.database) as c: self.assertEqual(c.execute('SELECT action FROM identity_audit WHERE business_id=?',(b,)).fetchone()[0],'business.create')
    def test_cross_tenant(self):
        _,a=self.user('alice'); _,b=self.user('bob'); x=self.business(a); self.branch(a,x)
        self.assertEqual(self.req('businesses',token=b)[1]['items'],[])
        for resource in ['branches','members']: self.assertEqual(self.req(f'businesses/{x}/{resource}',token=b)[0],404)
        self.assertEqual(self.req(f'businesses/{x}/branches','POST',{'name':'Intruder','timezone':'UTC'},b)[0],404)
    def test_branch_scope(self):
        _,a=self.user('alice'); u,b=self.user('bob'); x=self.business(a); first=self.branch(a,x); self.branch(a,x,'Second'); self.assertEqual(self.grant(a,x,u,'staff',first)[0],200)
        self.assertEqual([r['id'] for r in self.req(f'businesses/{x}/branches',token=b)[1]['items']],[first]); self.assertEqual(self.req(f'businesses/{x}/members',token=b)[0],403)
        self.assertEqual(self.req(f'businesses/{x}/branches','POST',{'name':'No','timezone':'UTC'},b)[0],403)
    def test_manager_permissions(self):
        _,a=self.user('alice'); u,b=self.user('bob'); x=self.business(a); self.grant(a,x,u,'manager'); self.branch(b,x); self.assertEqual(self.grant(b,x,u,'staff','x')[0],403)
    def test_cross_tenant_branch_constraint(self):
        _,a=self.user('alice'); u,b=self.user('bob'); x=self.business(a); y=self.business(b); other=self.branch(b,y)
        self.assertEqual(self.grant(a,x,u,'staff',other)[0],400)
        with connect(self.c.database) as c,self.assertRaises(sqlite3.IntegrityError): c.execute('INSERT INTO memberships VALUES (?,?,?,?)',(x,u,'staff',other))
    def test_owner_protection(self):
        u,a=self.user('alice'); x=self.business(a); self.assertEqual(self.grant(a,x,u,'manager')[0],403); self.assertEqual(self.req(f'businesses/{x}/members/{u}','DELETE',token=a)[0],403)
    def test_revoke_immediate(self):
        _,a=self.user('alice'); u,b=self.user('bob'); x=self.business(a); self.grant(a,x,u,'manager'); self.assertEqual(self.req(f'businesses/{x}/members/{u}','DELETE',token=a)[0],200); self.assertEqual(self.req(f'businesses/{x}/branches',token=b)[0],404)
    def test_invalid_timezone(self):
        _,a=self.user('alice'); x=self.business(a); self.assertEqual(self.req(f'businesses/{x}/branches','POST',{'name':'Invalid','timezone':'Mars/Olympus'},a)[0],400)
    def test_invalid_role(self):
        _,a=self.user('alice'); u,b=self.user('bob'); x=self.business(a); self.assertEqual(self.grant(a,x,u,'owner')[0],400)
    def test_multiple_businesses(self):
        _,a=self.user('alice'); x=self.business(a); y=self.business(a); self.assertEqual({r['id'] for r in self.req('businesses',token=a)[1]['items']},{x,y})
    def test_malformed_json_type(self): self.assertEqual(self.req('auth/register','POST',[])[0],400)
    def test_upgrade_from_previous(self):
        import shutil
        from tcdc.db import MIGRATIONS
        p=self.c.root/'prior'; p.mkdir(); shutil.copy(MIGRATIONS/'0001_foundation.sql',p)
        old=self.c.root/'old.sqlite3'; migrate(old,p); migrate(old)
        with connect(old) as c: self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
