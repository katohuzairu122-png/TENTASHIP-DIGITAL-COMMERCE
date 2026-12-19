try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import tempfile,unittest,sqlite3,shutil,hashlib,json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.identity import Identity,Fault
from tcdc.platform import Platform
from tcdc.global_ops import GlobalOps,registry
from tcdc.backup import snapshot,rehearse
class GlobalTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name);self.cfg=Config('test',self.root/'runtime');migrate(self.cfg.database);self.i=Identity(self.cfg.database);self.s=GlobalOps(self.cfg)
        self.u,self.token=self.user('owner');self.b=self.i.create_business(self.u,'Synthetic')['id'];self.v,self.other=self.user('other');self.other_b=self.i.create_business(self.v,'Other')['id'];p=Platform(self.cfg);self.op=p.provision('Operator','operator',60)['access_token'];self.aud=p.provision('Auditor','auditor',60)['access_token']
    def user(self,name):
        email=name+'@example.test';u=self.i.register(email,'password-12345',name)['id'];return u,self.i.login(email,'password-12345',name)['access_token']
    def fail(self,code,fn,*args):
        with self.assertRaises(Fault) as e:fn(*args)
        self.assertEqual(e.exception.code,code)
    def body(self,rev=0):return {'locale':'ar','region':'KW','currency':'KWD','expected_revision':rev}
    def test_registry(self):
        self.assertEqual(registry('ar')['direction'],'rtl');self.assertEqual(registry('en')['direction'],'ltr');self.assertEqual(registry('fr')['labels'].keys(),registry('en')['labels'].keys());self.assertEqual(registry('ar')['currencies']['KWD'],3);self.fail('unsupported_locale',registry,'xx')
    def test_preferences(self):
        self.assertIsNone(self.s.preferences(self.token,self.b)['currency']);d=self.s.preferences(self.token,self.b,self.body());self.assertEqual(d['revision'],1);self.assertEqual(self.s.preferences(self.token,self.b),d);self.fail('stale_revision',self.s.preferences,self.token,self.b,self.body());self.fail('unsupported_region_or_currency',self.s.preferences,self.token,self.b,{**self.body(1),'currency':'XYZ'});self.assertEqual(self.s.preferences(self.other,self.other_b)['revision'],0)
    def test_tenant_and_revocation(self):
        self.fail('not_found',self.s.preferences,self.other,self.b);branch=self.i.create_branch(self.u,self.b,'Main','Asia/Kuwait')['id'];self.i.grant(self.u,self.b,self.v,'staff',branch);self.fail('forbidden',self.s.preferences,self.other,self.b);self.i.logout(self.token);self.fail('authentication_required',self.s.preferences,self.token,self.b,self.body())
    def test_concurrent_revision(self):
        def change(_):
            try:self.s.preferences(self.token,self.b,self.body());return 'ok'
            except Fault as e:return e.code
        with ThreadPoolExecutor(2) as pool:self.assertEqual(sorted(pool.map(change,[1,2])),['ok','stale_revision'])
    def test_privacy_counts(self):
        d=self.s.data_inventory(self.token,self.b);self.assertEqual(d['record_counts']['memberships'],1);self.assertFalse(d['deletion_enabled']);self.assertNotIn('example.test',str(d));self.fail('not_found',self.s.data_inventory,self.other,self.b)
    def test_policy_versioning(self):
        draft={'kind':'terms','region':'GLOBAL','content':'Draft only','expected_revision':0};self.fail('platform_forbidden',self.s.policies,self.aud,draft);self.fail('platform_authentication_required',self.s.policies,self.token,draft);d=self.s.policies(self.op,draft);self.assertEqual(d['content_sha256'],hashlib.sha256(b'Draft only').hexdigest());self.fail('stale_revision',self.s.policies,self.op,draft);self.s.policies(self.op,{**draft,'content':'Revised','expected_revision':1});self.assertEqual([r['version'] for r in self.s.policies(self.aud)['items']],[2,1]);self.assertFalse(self.s.policies(self.aud)['legal_review']);
        with connect(self.cfg.database) as c:
            with self.assertRaises(sqlite3.IntegrityError):c.execute('DELETE FROM policy_drafts')
    def test_backup_rehearsal(self):
        self.s.preferences(self.token,self.b,self.body());path=self.root/'snapshot';m=snapshot(self.cfg,path);self.assertEqual(len(m['migrations']),MIGRATION_COUNT);self.assertEqual((path/'snapshot.sqlite3').stat().st_mode&0o777,0o600) if __import__('os').name == 'posix' else self.assertTrue((path/'snapshot.sqlite3').is_file());out=self.root/'restored';r=rehearse(self.cfg,path,out);self.assertFalse(r['activated']);
        with connect(out/'rehearsal.sqlite3') as c:self.assertEqual(c.execute('SELECT locale FROM business_regions').fetchone()[0],'ar');self.assertEqual(c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0],0);self.assertEqual(c.execute('SELECT COUNT(*) FROM platform_credentials WHERE revoked_at IS NULL').fetchone()[0],0)
        self.assertEqual(self.i.authenticate(self.token)['id'],self.u)
        with self.assertRaises(FileExistsError):rehearse(self.cfg,path,out)
        with self.assertRaises(ValueError):rehearse(self.cfg,path,self.cfg.root/'restore')
    def test_tampered_backup(self):
        path=self.root/'snapshot';snapshot(self.cfg,path);db=path/'snapshot.sqlite3';db.write_bytes(db.read_bytes()+b'x');out=self.root/'bad'
        with self.assertRaises(ValueError):rehearse(self.cfg,path,out)
        self.assertFalse(out.exists())
    def test_migration(self):
        folder=self.root/'old';folder.mkdir();[shutil.copy(p,folder) for p in MIGRATIONS.glob('*.sql') if p.name<'0013'];db=self.root/'old.sqlite';migrate(db,folder);i=Identity(db);u=i.register('x@sample.test','password-12345','test')['id'];b=i.create_business(u,'Existing')['id'];migrate(db)
        with connect(db) as c:self.assertEqual(c.execute('SELECT name FROM businesses WHERE id=?',(b,)).fetchone()[0],'Existing');self.assertEqual(c.execute('SELECT COUNT(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
