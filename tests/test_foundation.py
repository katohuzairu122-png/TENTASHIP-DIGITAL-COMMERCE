try:
    from migration_count import MIGRATION_COUNT
except ImportError:
    from tests.migration_count import MIGRATION_COUNT
import os, tempfile, unittest, json, shutil
from pathlib import Path
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from concurrent.futures import ThreadPoolExecutor
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.app import create_app
from tcdc.storage import PrivateStorage
from tcdc.jobs import Jobs

class FoundationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name); self.c=Config('test',self.root); migrate(self.c.database)
        self.now=100; self.q=Jobs(self.c.database,lambda:self.now)
    def request(self,path,method='GET'):
        e={}; setup_testing_defaults(e); e.update(PATH_INFO=path,REQUEST_METHOD=method); result=[]
        body=b''.join(create_app(self.c)(e,lambda s,h:result.extend([s,dict(h)])))
        return *result,body
    def test_migration_repeat(self):
        migrate(self.c.database)
        with connect(self.c.database) as c: self.assertEqual(c.execute('SELECT count(*) FROM schema_migrations').fetchone()[0],MIGRATION_COUNT)
    def test_migration_drift(self):
        p=self.root/'migration'; shutil.copytree(MIGRATIONS,p); f=p/'0001_foundation.sql'; f.write_text(f.read_text()+'\n')
        with self.assertRaises(ValueError): migrate(self.c.database,p)
    def test_migration_rollback(self):
        p=self.root/'migration'; shutil.copytree(MIGRATIONS,p); (p/'0007_bad.sql').write_text('CREATE TABLE doomed (id INTEGER);\nINVALID SQL;\n')
        with self.assertRaises(Exception): migrate(self.c.database,p)
        with connect(self.c.database) as c: self.assertIsNone(c.execute("SELECT name FROM sqlite_master WHERE name='doomed'").fetchone())
    def test_environment_isolation(self):
        with patch.dict(os.environ,{'TCDC_ENV':'development','TCDC_DATA_DIR':str(self.root)},clear=True): d=Config.load()
        with patch.dict(os.environ,{'TCDC_ENV':'staging','TCDC_DATA_DIR':str(self.root)},clear=True): s=Config.load()
        self.assertNotEqual(d.database,s.database)
    def test_production_blocked(self):
        with patch.dict(os.environ,{'TCDC_ENV':'production'},clear=True),self.assertRaises(ValueError): Config.load()
    def test_external_bind_blocked(self):
        with patch.dict(os.environ,{'TCDC_HOST':'0.0.0.0'},clear=True),self.assertRaises(ValueError): Config.load()
    def test_home_public(self):
        s,h,b=self.request('/'); self.assertEqual(s,'200 OK'); self.assertIn(b'Catalogue',b); self.assertIn('Content-Security-Policy',h)
    def test_health(self): self.assertEqual(json.loads(self.request('/api/v1/health')[2])['status'],'ok')
    def test_ready(self): self.assertEqual(json.loads(self.request('/api/v1/ready')[2])['status'],'ready')
    def test_not_ready(self):
        self.c=Config('test',self.root/'missing'); self.assertTrue(self.request('/api/v1/ready')[0].startswith('503'))
    def test_private_path_not_exposed(self): self.assertTrue(self.request('/private/media')[0].startswith('404'))
    def test_write_denied(self): self.assertTrue(self.request('/api/v1/orders','POST')[0].startswith('405'))
    def test_head(self): self.assertEqual(self.request('/','HEAD')[2],b'')
    def test_storage(self):
        s=PrivateStorage(self.root/'objects'); k=s.put(b'abc'); self.assertEqual(s.get(k),b'abc')
        with self.assertRaises(ValueError): s.get('../secret')
        with self.assertRaises(ValueError): s.put(b'x'*(s.MAX_BYTES+1))
    def test_job_once(self):
        key=self.q.enqueue('foundation.noop',{}); self.assertTrue(self.q.run_once()); self.assertFalse(self.q.run_once())
        with connect(self.c.database) as c: self.assertEqual(c.execute('SELECT state FROM jobs WHERE id=?',(key,)).fetchone()[0],'done')
    def test_job_concurrent_claim(self):
        self.q.enqueue('foundation.noop',{});
        with ThreadPoolExecutor(2) as pool: claimed=list(pool.map(lambda _:self.q.claim(),range(2)))
        self.assertEqual(sum(x is not None for x in claimed),1)
    def test_job_lease(self):
        self.q.enqueue('foundation.noop',{}); a=self.q.claim(1); self.now+=1; b=self.q.claim(1)
        self.assertFalse(self.q.finish(a,True)); self.assertTrue(self.q.finish(b,True))
    def test_job_retry_dead(self):
        self.q.enqueue('foundation.noop',{})
        for _ in range(3):
            j=self.q.claim(); self.assertTrue(self.q.finish(j,False)); self.now+=10
        self.assertIsNone(self.q.claim())
        with connect(self.c.database) as c: self.assertEqual(c.execute('SELECT state FROM jobs').fetchone()[0],'dead')
    def test_job_unknown(self):
        with self.assertRaises(ValueError): self.q.enqueue('payment',{})
if __name__=='__main__': unittest.main()
