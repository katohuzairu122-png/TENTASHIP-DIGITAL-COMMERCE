import io,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from wsgiref.util import setup_testing_defaults
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import migrate,connect,MIGRATIONS
from tcdc.release import preflight,schema_ready

class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        self.cfg=Config('test',Path(temp.name));migrate(self.cfg.database)
    def call(self,path,method='GET',raw=b''):
        e={};setup_testing_defaults(e);e.update(PATH_INFO=path,REQUEST_METHOD=method,CONTENT_TYPE='application/json',CONTENT_LENGTH=str(len(raw)));e['wsgi.input']=io.BytesIO(raw);out=[]
        data=b''.join(create_app(self.cfg)(e,lambda s,h:out.extend([s,dict(h)])))
        return out,json.loads(data)
    def test_preflight_never_authorizes(self):
        p=preflight(self.cfg);self.assertTrue(p['schema_manifest_matches']);self.assertFalse(p['release_ready']);self.assertFalse(p['owner_authorized']);self.assertFalse(p['production_supported'])
    def test_direct_configuration_guards(self):
        for env,host,port in [('production','127.0.0.1',8080),('test','0.0.0.0',8080),('test','127.0.0.1',0)]:
            with self.assertRaises(ValueError):Config(env,self.cfg.root,host,port)
    def test_stale_migration_not_ready(self):
        with connect(self.cfg.database) as c:c.execute('DELETE FROM schema_migrations WHERE version=?',(sorted(MIGRATIONS.glob('*.sql'))[-1].name,))
        self.assertFalse(schema_ready(self.cfg.database));self.assertEqual(self.call('/api/v1/ready')[0][0],'503 Service Unavailable')
    def test_tampered_manifest_not_ready(self):
        with connect(self.cfg.database) as c:c.execute("UPDATE schema_migrations SET sha256='invalid'")
        self.assertFalse(schema_ready(self.cfg.database))
    def test_absent_database_not_created(self):
        p=self.cfg.root/'absent.sqlite3';self.assertFalse(schema_ready(p));self.assertFalse(p.exists())
    def test_deep_json_rejected(self):
        raw=b'{"email":'+b'['*1500+b'0'+b']'*1500+b'}';out,data=self.call('/api/v1/auth/login','POST',raw);self.assertEqual(out[0],'400 Bad Request');self.assertIn(data['error'],('invalid_json','invalid_email'))
        with patch('tcdc.identity_api.json.loads',side_effect=RecursionError):
            # Exercise the parser failure directly across Python versions.
            e={};setup_testing_defaults(e);e.update(PATH_INFO='/api/v1/auth/login',REQUEST_METHOD='POST',CONTENT_TYPE='application/json',CONTENT_LENGTH='2');e['wsgi.input']=io.BytesIO(b'{}');out=[]
            result=b''.join(create_app(self.cfg)(e,lambda status,headers:out.append(status)))
        self.assertEqual(out[0],'400 Bad Request');self.assertEqual(json.loads(result)['error'],'invalid_json')
    def test_health_privacy_headers(self):
        out,data=self.call('/api/v1/health');self.assertEqual(out[1]['Cache-Control'],'no-store');self.assertEqual(out[1]['X-Frame-Options'],'DENY');self.assertNotIn(str(self.cfg.root),str(data))
